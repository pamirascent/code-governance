import {
  isJsonRecord,
  parseBoundedJson,
  readNonNegativeInt,
} from "./import-parse-helpers.js";

export interface CoverageMetric {
  total: number;
  covered: number;
  skipped: number;
  percentage: number | null;
}
export type CoverageImport =
  | {
      status: "parsed";
      metrics: Record<
        "lines" | "statements" | "functions" | "branches",
        CoverageMetric
      >;
    }
  | { status: "invalid" };
/** Imported totals are unverified; zero totals have unknown percentages. */
export function parseCoverageSummary(raw: unknown): CoverageImport {
  const invalid: CoverageImport = { status: "invalid" };
  const parsed = parseBoundedJson(raw, 262144);
  if (!parsed.ok) return invalid;
  const root = parsed.root;
  if (
    !isJsonRecord(root) ||
    Object.keys(root).length > 1001 ||
    !Object.hasOwn(root, "total") ||
    !isJsonRecord(root.total)
  )
    return invalid;
  const summary = root.total;
  const metric = (name: string): CoverageMetric | null => {
    if (!Object.hasOwn(summary, name)) return null;
    const item = summary[name];
    if (!isJsonRecord(item)) return null;
    const total = readNonNegativeInt(item, "total");
    const covered = readNonNegativeInt(item, "covered");
    const skipped = readNonNegativeInt(item, "skipped");
    if (
      total === null ||
      covered === null ||
      skipped === null ||
      covered > total ||
      skipped > total
    )
      return null;
    return {
      total,
      covered,
      skipped,
      percentage: total === 0 ? null : (covered / total) * 100,
    };
  };
  const lines = metric("lines");
  const statements = metric("statements");
  const functions = metric("functions");
  const branches = metric("branches");
  if (!lines || !statements || !functions || !branches) return invalid;
  return {
    status: "parsed",
    metrics: { lines, statements, functions, branches },
  };
}
