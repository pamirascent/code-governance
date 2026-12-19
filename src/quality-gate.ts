export type { OnUnknown } from "./quality-gate-shared.js";
import type { QualityGate } from "./quality-gate-shared.js";
export type { QualityGate } from "./quality-gate-shared.js";
import type { GateMeasures } from "./quality-gate-shared.js";
export type { GateMeasures } from "./quality-gate-shared.js";
export { noMeasures } from "./quality-gate-shared.js";
export type { GateDecision } from "./quality-gate-shared.js";
export { decideWithGate } from "./quality-gate-shared.js";
export { readPages } from "./scanner-pages.js";
import { gateSchema } from "./gate-schema.js";

export {
  gateSchema,
  activeException,
  reviewedException,
} from "./gate-schema.js";
export { evaluateReport } from "./report-gate.js";
export { evaluateLicenses } from "./sbom.js";
export { changedFindings } from "./pr-findings.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { unknownText } from "./quality-scan.js";

const fail = (message: string): never => {
  throw new Error(`invalid quality gate: ${message}`);
};
export function parseGate(source: string): QualityGate {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    return fail("not valid JSON");
  }
  const parsed = gateSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (issue.code === "unrecognized_keys")
    return fail("unknown key gate." + issue.keys[0]);
  const path = "gate." + issue.path.join(".");
  if (issue.code === "invalid_type" && issue.message.includes("undefined"))
    return fail("missing key " + path);
  return fail(path + " " + issue.message);
}

/** The gate shipped next to the compiled tooling (`dist/src` -> repository root). */
export const defaultGatePath = join(
  import.meta.dirname,
  "..",
  "..",
  "gates",
  "default.json",
);
export async function loadGate(path = defaultGatePath): Promise<QualityGate> {
  return parseGate(await readFile(path, "utf8"));
}

/** Reduce the new-code measures to what the gate evaluates (lines coverage, duplication). */
export function gateMeasuresFrom(
  measures: readonly {
    id: string;
    scope: string;
    state: string;
    percent?: number;
    reason?: string;
  }[],
): GateMeasures {
  const pick = (id: string) =>
    measures.find((m) => m.id === id && m.scope === "new-code");
  const coverage = pick("coverage.lines");
  const duplication = pick("duplication.lines");
  const value = (m: ReturnType<typeof pick>): number | null =>
    m?.state === "known" && m.percent !== undefined ? m.percent : null;
  return {
    newCodeCoveragePercent: value(coverage),
    newCodeDuplicationPercent: value(duplication),
    newCodeCoverageUnknown: unknownText(coverage?.reason ?? "no-report"),
    newCodeDuplicationUnknown: unknownText(duplication?.reason ?? "no-report"),
  };
}
