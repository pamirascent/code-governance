import {
  type EnvelopeScope,
  envelopeLimits,
  isValidScope,
} from "./adapter-envelope.js";
import { maxStreamPages } from "./scanner-process.js";
import {
  validFiles,
  adapterLimits,
  type ParsedOutput,
} from "./scanner-adapter.js";
import { validatedStreamResult, type StreamResult } from "./scanner-pages.js";
import {
  customerRules,
  admittedVersion,
  type Audience,
  type ReportEngine,
  pythonProfile,
  legalDenial,
} from "./scanner-policy.js";
import { parseSemgrepReport } from "./semgrep-adapter.js";
import { verifySast } from "./sast-registry.js";
import { parseGitleaksReport } from "./gitleaks-adapter.js";
import { parseShellcheckReport } from "./lint-engines.js";
import { parseSarif, parseKtlintReport } from "./kotlin-adapter.js";
import { parseCheckstyleXml, parsePmdSarif } from "./java-adapters.js";
import { parseRuffReport } from "./ruff-adapter.js";
import { ruffStream } from "./ruff-stream.js";
import { parseEslintFindings } from "./eslint-import.js";
import { assembleDrafts } from "./finding-assembly.js";
import { isRecord } from "./measure-common.js";

export interface ReportInput {
  engine: Exclude<ReportEngine, "jscpd">;
  version: string;
  audience?: Audience;
  scope: EnvelopeScope;
  files: Readonly<Record<string, string>>;
  pathRoot: string;
  rulesetVersion: string;
  configVersion: string;
  raw: string;
}
function invalid(): never {
  throw new TypeError("Invalid scanner report");
}

function python(input: ReportInput) {
  const { engine, raw, pathRoot } = input;
  if (engine === "ruff" && raw.trimStart().startsWith("[")) {
    const list: unknown = JSON.parse(raw);
    if (
      !Array.isArray(list) ||
      list.length > envelopeLimits.findings * maxStreamPages
    )
      return invalid();
    return lines(list);
  }
  return lines();
  function lines(records?: unknown[]) {
    const stream = ruffStream((line) => {
      if (engine === "ruff") return parseRuffReport("[" + line + "]", pathRoot);
      if (engine === "vulture") {
        const m =
          /^([^:\r\n]{1,512}):(\d+): (.+) \((\d{1,3})% confidence\)$/.exec(
            line.trim(),
          );
        if (
          !m ||
          Number(m[4]) < pythonProfile.vulture.minConfidence ||
          Number(m[4]) > 100
        )
          return invalid();
        return assembleDrafts(
          engine,
          [
            {
              ruleId: "unused-code",
              path: m[1],
              line: Number(m[2]),
              column: 1,
              severity: m[4],
              message: m[3],
            },
          ],
          pathRoot,
          false,
        );
      }
      const d: unknown = JSON.parse(line);
      if (
        !isRecord(d) ||
        typeof d.column !== "number" ||
        !Number.isSafeInteger(d.column) ||
        d.column >= envelopeLimits.maxLine ||
        d.column < 0 ||
        typeof d.message !== "string"
      )
        return invalid();
      return assembleDrafts(
        engine,
        [
          {
            path: d.file,
            line: d.line,
            column: d.column + 1,
            ruleId: d.code ?? "mypy",
            severity: d.severity,
            message: d.message,
          },
        ],
        pathRoot,
        false,
      );
    }, engine);
    if (records) {
      for (const record of records)
        stream.consume(Buffer.from(JSON.stringify(record) + "\n"));
    } else {
      const data = Buffer.from(raw);
      for (let i = 0; i < data.length; i += 65536)
        stream.consume(data.subarray(i, i + 65536));
    }
    return stream.finish();
  }
}

function parse(input: ReportInput): ParsedOutput | undefined {
  const { engine, raw, pathRoot } = input;
  switch (engine) {
    case "ruff":
    case "mypy":
    case "vulture":
      return python(input);
    case "gitleaks":
      return parseGitleaksReport(raw, false, pathRoot);
    case "shellcheck":
      return parseShellcheckReport(raw);
    case "eslint": {
      const result = parseEslintFindings(raw, {
        ...input.scope,
        pathRoot,
        engineVersion: input.version,
        rulesetVersion: input.rulesetVersion,
        configVersion: input.configVersion,
      });
      return result.status === "parsed"
        ? {
            findings: result.envelope.findings,
            partial: result.envelope.reason,
          }
        : undefined;
    }
    case "checkstyle":
      if (raw.trimStart().startsWith("<"))
        return parseCheckstyleXml(raw, pathRoot);
      break;
    case "ktlint":
      if (raw.trimStart().startsWith("["))
        return parseKtlintReport(raw, pathRoot);
      break;
    case "detekt":
    case "spotbugs":
    case "semgrep":
    case "pmd":
      break;
    default:
      return invalid();
  }
  const root: unknown = JSON.parse(raw);
  if (!isRecord(root)) return invalid();
  if (engine === "semgrep") verifySast(root, input.rulesetVersion);
  if (root.runs !== undefined) {
    if (
      !Array.isArray(root.runs) ||
      !root.runs.length ||
      root.version !== "2.1.0"
    )
      return invalid();
    for (const run of root.runs as unknown[]) {
      if (!isRecord(run) || !isRecord(run.tool) || !isRecord(run.tool.driver))
        return invalid();
      const driver = run.tool.driver;
      if (
        typeof driver.name !== "string" ||
        driver.name.toLowerCase() !== engine ||
        (driver.semanticVersion ?? driver.version ?? input.version) !==
          input.version
      )
        return invalid();
      if (
        run.invocations !== undefined &&
        (!Array.isArray(run.invocations) ||
          run.invocations.some(
            (v: unknown) => !isRecord(v) || v.executionSuccessful === false,
          ))
      )
        return invalid();
    }
  }
  if (engine === "semgrep") {
    return root.runs
      ? parseSarif(engine, raw, pathRoot)
      : parseSemgrepReport(raw);
  }
  if (engine === "pmd") return parsePmdSarif(raw, pathRoot);
  return parseSarif(engine, raw, pathRoot);
}

/** Imports are never execution evidence. Malformed JSON errors can include raw source. */
export function importScannerReport(input: ReportInput): StreamResult {
  const { engine, scope, files, version, raw, rulesetVersion, configVersion } =
    input;
  admittedVersion(engine, input.audience ?? "customer", version);
  if (
    input.audience !== "internal" &&
    (!Object.hasOwn(customerRules, engine) ||
      customerRules[engine as keyof typeof customerRules] !== rulesetVersion)
  )
    throw new Error(legalDenial);
  if (
    !version ||
    !isValidScope(scope) ||
    typeof raw !== "string" ||
    Buffer.byteLength(raw) > adapterLimits.totalBytes ||
    !validFiles(files)
  )
    return invalid();
  try {
    const output = parse(input);
    if (!output || output.findings.some((f) => !Object.hasOwn(files, f.path)))
      return invalid();
    const result = validatedStreamResult(
      {
        ...scope,
        schemaVersion: 1,
        engine: { id: engine, version },
        rulesetVersion,
        configVersion,
        provenance: "imported-unverified",
        ...(output.partial
          ? { status: "incomplete", reason: output.partial }
          : { status: "completed" }),
        findings: output.findings,
      },
      scope,
      files,
    );
    return result ?? invalid();
  } catch (error) {
    if (
      engine === "semgrep" &&
      error instanceof Error &&
      error.message === legalDenial
    )
      throw error;
    return invalid();
  }
}
