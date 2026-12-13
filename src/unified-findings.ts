import {
  validateEnvelope,
  type EnvelopeScope,
  type AdapterFinding,
} from "./adapter-envelope.js";
import { normalisedSnippet, stableFingerprint } from "./finding-compare.js";
import { compareText } from "./measure-common.js";
import { readPages, type StreamResult } from "./scanner-pages.js";
import { maxStreamPages } from "./scanner-process.js";

export interface QualityRun {
  scope: EnvelopeScope;
  results: readonly StreamResult[];
  /** Source snapshot for this commit. Paged results use their exact input subset. */
  inputsByEngine?: Readonly<Record<string, readonly string[]>>;
  files: Readonly<Record<string, string>>;
}
interface UnifiedFinding extends AdapterFinding {
  engine: string;
  provenance: "adapter-executed" | "imported-unverified";
  canonicalFingerprint: string;
}
function reject(): never {
  throw new Error("Incomparable scanner evidence");
}

function collect(run: QualityRun) {
  const engines = new Map<string, string>();
  const findings: UnifiedFinding[] = [];
  const lines = new Map<string, string[]>();
  for (const result of run.results) {
    if (result.status !== "completed") return reject();
    const first = "pages" in result ? result.pages[0] : result;
    const checked = validateEnvelope(JSON.stringify(first), run.scope);
    if (!checked.ok || checked.envelope.status !== "completed") return reject();
    const header = checked.envelope;
    const engine = header.engine.id;
    if (engines.has(engine)) return reject();
    const expected = run.inputsByEngine?.[engine] ?? Object.keys(run.files);
    const subset = Object.fromEntries(
      expected.map((path) => {
        if (!Object.hasOwn(run.files, path)) return reject();
        return [path, run.files[path]];
      }),
    );
    if (expected.length !== Object.keys(subset).length) return reject();
    engines.set(
      engine,
      JSON.stringify([
        header.engine.version,
        header.rulesetVersion,
        header.configVersion,
        header.provenance,
        Object.keys(subset).sort(compareText),
      ]),
    );
    let list = header.findings;
    if ("pages" in result) {
      if (result.pages.length > maxStreamPages) return reject();
      list = readPages(
        result.index,
        result.pages.map((p) => JSON.stringify(p)),
        run.scope,
        subset,
      );
    }
    const seen = new Map<string, number>();
    list.sort(
      (a, b) =>
        compareText(a.path, b.path) ||
        a.range.startLine - b.range.startLine ||
        a.range.startColumn - b.range.startColumn ||
        compareText(a.fingerprint, b.fingerprint),
    );
    for (const f of list) {
      if (!Object.hasOwn(subset, f.path)) return reject();
      let source = lines.get(f.path);
      if (!source) {
        source = run.files[f.path].split(/\r\n|\r|\n/);
        lines.set(f.path, source);
      }
      if (f.range.endLine > source.length) return reject();
      // Never hash secret material as a cross-run identifier.
      const snippet =
        engine === "gitleaks"
          ? JSON.stringify([
              f.range.startLine,
              f.range.startColumn,
              f.range.endLine,
              f.range.endColumn,
            ])
          : normalisedSnippet(source, f.range);
      const key = stableFingerprint(engine, f.ruleId, f.path, snippet);
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      findings.push({
        ...f,
        engine,
        provenance: header.provenance,
        canonicalFingerprint: occurrence
          ? stableFingerprint(engine, f.ruleId, f.path, snippet, occurrence)
          : key,
      });
    }
  }
  if (!engines.size) return reject();
  return {
    engines,
    findings: findings.sort((a, b) =>
      compareText(a.canonicalFingerprint, b.canonicalFingerprint),
    ),
  };
}
export function aggregateFindings(run: QualityRun) {
  return collect(run).findings;
}

/** Symmetric complete runs only. Import comparisons retain unverified provenance. */
export function compareRuns(baseline: QualityRun, current: QualityRun) {
  for (const field of [
    "tenantId",
    "repository",
    "projectId",
    "sourceId",
  ] as const)
    if (baseline.scope[field] !== current.scope[field]) return reject();
  const before = collect(baseline),
    after = collect(current);
  if (before.engines.size !== after.engines.size) return reject();
  for (const [id, definition] of before.engines)
    if (after.engines.get(id) !== definition) return reject();
  const old = new Set(before.findings.map((f) => f.canonicalFingerprint));
  const now = new Set(after.findings.map((f) => f.canonicalFingerprint));
  return {
    new: after.findings.filter((f) => !old.has(f.canonicalFingerprint)),
    fixed: before.findings.filter((f) => !now.has(f.canonicalFingerprint)),
    unchanged: after.findings.filter((f) => old.has(f.canonicalFingerprint)),
  };
}
