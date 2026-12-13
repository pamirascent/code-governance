import { extname } from "node:path";
import { z } from "zod";
import {
  findingFingerprint,
  isValidScope,
  type EnvelopeScope,
  type AdapterFinding,
  envelopeLimits,
} from "./adapter-envelope.js";
import { validFiles } from "./scanner-adapter.js";
import { validatedStreamResult, type StreamResult } from "./scanner-pages.js";
import { customerEngineAllowed, legalDenial } from "./scanner-policy.js";
import { osvPin } from "./scanner-pins.js";
import { parseOsvReport } from "./osv-adapter.js";
import { indexSymbols, parserProfile } from "./symbol-index.js";

const extensions = {
  go: ".go",
  csharp: ".cs",
  rust: ".rs",
  swift: ".swift",
  dart: ".dart",
};
const report = z.object({
  results: z
    .array(
      z.object({
        source: z.object({ path: z.string() }),
        packages: z.array(
          z.object({
            package: z.object({
              name: z.string().min(1),
              version: z.string().min(1),
              ecosystem: z.string().min(1),
            }),
            vulnerabilities: z
              .array(z.object({ id: z.string().min(1) }))
              .optional(),
          }),
        ),
      }),
    )
    .min(1),
});
export interface LanguageScan {
  language: keyof typeof extensions;
  scope: EnvelopeScope;
  files: Record<string, string>;
  dependencies: {
    engine: "osv";
    version: string;
    commitSha: string;
    path: string;
    json: string;
  };
}

/** First-party metrics and a scoped offline OSV import. Never execute a caller-supplied tool. */
export function scanLanguage({
  language,
  scope,
  files,
  dependencies: d,
}: LanguageScan): StreamResult {
  if (
    !Object.hasOwn(extensions, language) ||
    !z.literal("osv").safeParse(d.engine).success ||
    d.version !== osvPin.version ||
    !customerEngineAllowed(d.engine) ||
    !customerEngineAllowed("ast-grep")
  )
    throw new Error(legalDenial);
  if (
    !isValidScope(scope) ||
    !validFiles(files) ||
    scope.commitSha !== d.commitSha ||
    !Object.hasOwn(files, d.path) ||
    !d.path.endsWith(".cdx.json") ||
    Buffer.byteLength(d.json) > envelopeLimits.rawBytes
  )
    throw new Error("Invalid language scan");
  const profile = parserProfile(language);
  const engine = { id: "bps-" + language, version: "1.0.0" };
  const findings: AdapterFinding[] = [];
  const seen = new Set<string>();
  const paths = Object.keys(files)
    .filter((path) => extname(path) === extensions[language])
    .sort();
  if (!paths.length) throw new Error("Missing language inputs");
  let failed = false;
  try {
    for (const path of paths) {
      for (const { line, column, end, exact, complexity, size } of indexSymbols(
        language,
        files[path],
      )) {
        function emit(ruleId: string, message: string) {
          const item = {
            ruleId,
            nativeSeverity: "warning",
            path,
            range: {
              startLine: line,
              startColumn: column,
              endLine: end,
              endColumn: end === line ? column : 1,
            },
            message,
          };
          findings.push({
            ...item,
            fingerprint: findingFingerprint(engine.id, item),
          });
        }
        if (complexity > 10) emit("complexity", "Branch complexity exceeds 10");
        if (size >= 12 && seen.has(exact))
          emit("duplication", "Repeated function body");
        seen.add(exact);
      }
    }
    const parsed = report.parse(JSON.parse(d.json));
    const osv = parseOsvReport(d.json, d.path, engine.id);
    if (!osv || parsed.results.some((r) => r.source.path !== d.path))
      throw new Error("Invalid dependency evidence");
    findings.push(...osv.envelope);
  } catch {
    failed = true;
  }
  const result = validatedStreamResult(
    {
      ...scope,
      schemaVersion: 1,
      engine,
      provenance: "imported-unverified",
      configVersion: [
        "osv",
        d.version,
        "ast",
        profile.engine,
        profile.grammar,
      ].join("-"),
      rulesetVersion: "symbols-v1",
      ...(failed
        ? { status: "failed" as const, reason: "invalid-output" as const }
        : { status: "completed" as const }),
      findings: failed ? [] : findings,
    },
    scope,
    files,
  );
  if (!result) throw new Error("Invalid language envelope");
  return result;
}
