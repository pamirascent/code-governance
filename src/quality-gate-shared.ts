import { activeException } from "./gate-schema.js";
import {
  newFindings,
  normaliseSeverity,
  severityLevels,
  type Baseline,
  type Decision,
  type EngineId,
  type EngineResult,
  type Severity,
} from "./quality-scan.js";

/** Missing measures never pass silently: `fail` blocks, `report` is shown but does not block. */
export type OnUnknown = "fail" | "report";

export interface QualityGate {
  schemaVersion: 1;
  name: string;
  version: string;
  basis: string;
  newIssues: { failOnSeverity: Severity };
  secrets: { maxFindings: number };
  requiredEnginesMustComplete: boolean;
  /**
   * Engines that are reported but not required: when one fails or is
   * incomplete it is listed, and `requiredEnginesMustComplete` ignores it.
   * Their findings still count at their normalised severity. Optional in a
   * gate file; absent means every engine is required.
   */
  advisoryEngines?: readonly EngineId[];
  newCodeCoverage: { minPercent: number; onUnknown: OnUnknown };
  newCodeDuplication: { maxPercent: number; onUnknown: OnUnknown };
}

/** Measured new-code percentages; `null` means the workflow did not measure it. */
export interface GateMeasures {
  newCodeCoveragePercent: number | null;
  newCodeDuplicationPercent: number | null;
  /** Why a measure is unknown; shown when `onUnknown` is `fail`. */
  newCodeCoverageUnknown?: string;
  newCodeDuplicationUnknown?: string;
}

export const noMeasures: GateMeasures = {
  newCodeCoveragePercent: null,
  newCodeDuplicationPercent: null,
};

const rank = (severity: Severity): number => severityLevels.indexOf(severity);

export interface GateDecision extends Decision {
  gate: { name: string; version: string };
  exclusions?: ReturnType<typeof activeException>[];
}

/**
 * Evaluate the gate. With a comparable baseline only findings absent from it
 * count as new; without one every finding counts (fail closed). Engines that
 * are failed or incomplete block, and skipped engines are not clean results
 * but are not required engines either.
 */
export function decideWithGate(
  results: readonly EngineResult[],
  options: {
    enforce: boolean;
    gate: QualityGate;
    baseline?: Baseline | null;
    measures?: GateMeasures;
    review?: {
      tenantId: string;
      repository: string;
      reviewers: readonly string[];
      now: Date;
      exceptions: readonly unknown[];
    };
  },
): GateDecision {
  const { gate, review } = options;
  const approved =
    review?.exceptions.map((input) => {
      const value = activeException(input, review.now);
      if (
        value.gateVersion !== gate.version ||
        value.tenantId !== review.tenantId ||
        value.repository !== review.repository ||
        !review.reviewers.includes(value.reviewedBy)
      )
        throw new Error("Unauthorized exception");
      return value;
    }) ?? [];
  const exclusions: typeof approved = [];
  const measures = options.measures ?? noMeasures;
  const reasons: string[] = [];
  const broken = results
    .filter((r) => r.status === "failed" || r.status === "incomplete")
    .map((r) => r.engine);
  const advisory = gate.advisoryEngines ?? [];
  const requiredBroken = broken.filter((id) => !advisory.includes(id));
  if (gate.requiredEnginesMustComplete && requiredBroken.length)
    reasons.push(`failed or incomplete: ${requiredBroken.join(", ")}`);
  let blocking = 0;
  let secrets = 0;
  for (const result of results) {
    if (result.status !== "completed" && result.status !== "incomplete")
      continue;
    const fresh = (
      newFindings(result, options.baseline ?? null) ?? result.findings
    ).filter((finding) => {
      const match = approved.find(
        (e) =>
          e.engine === result.engine &&
          e.fingerprint === finding.fingerprint &&
          e.path === finding.path &&
          e.ruleId === finding.ruleId,
      );
      if (match) exclusions.push(match);
      return !match;
    });
    if (result.engine === "gitleaks") secrets += fresh.length;
    for (const finding of fresh)
      if (
        rank(normaliseSeverity(result.engine, finding.nativeSeverity)) >=
        rank(gate.newIssues.failOnSeverity)
      )
        blocking += 1;
  }
  if (blocking)
    reasons.push(
      `${String(blocking)} new finding(s) at or above ${gate.newIssues.failOnSeverity}`,
    );
  if (secrets > gate.secrets.maxFindings)
    reasons.push(
      `${String(secrets)} secret finding(s), allowed ${String(gate.secrets.maxFindings)}`,
    );
  const measure = (
    label: string,
    value: number | null,
    ok: (n: number) => boolean,
    rule: string,
    unknown: OnUnknown,
    why?: string,
  ): void => {
    if (value === null) {
      if (unknown === "fail")
        reasons.push(`${label} not measured${why ? ` (${why})` : ""}`);
    } else if (!ok(value))
      reasons.push(`${label} ${String(value)}%, required ${rule}`);
  };
  measure(
    "new-code coverage",
    measures.newCodeCoveragePercent,
    (n) => n >= gate.newCodeCoverage.minPercent,
    `>= ${String(gate.newCodeCoverage.minPercent)}%`,
    gate.newCodeCoverage.onUnknown,
    measures.newCodeCoverageUnknown,
  );
  measure(
    "new-code duplication",
    measures.newCodeDuplicationPercent,
    (n) => n <= gate.newCodeDuplication.maxPercent,
    `<= ${String(gate.newCodeDuplication.maxPercent)}%`,
    gate.newCodeDuplication.onUnknown,
    measures.newCodeDuplicationUnknown,
  );
  const wouldFail = reasons.length > 0;
  return {
    ...(exclusions.length ? { exclusions } : {}),
    mode: options.enforce ? "enforce" : "advisory",
    threshold: gate.newIssues.failOnSeverity,
    broken,
    blocking,
    wouldFail,
    exitCode: options.enforce && wouldFail ? 1 : 0,
    reasons,
    gate: { name: gate.name, version: gate.version },
  };
}
