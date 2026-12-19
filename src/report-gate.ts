import { parseOsvReport } from "./osv-adapter.js";
import { parseTrivyReport } from "./trivy-adapter.js";
import { decideWithGate, type QualityGate } from "./quality-gate-shared.js";

type Report =
  | { engine: "osv"; artefactPath: string; json: string }
  | { engine: "trivy"; json: string };

/** Evaluate offline imports without launching engines or treating a malformed report as clean. */
export function evaluateReport(report: Report, gate: QualityGate) {
  const parsed =
    report.engine === "osv"
      ? parseOsvReport(report.json, report.artefactPath)
      : parseTrivyReport(report.json);
  if (!parsed)
    throw new TypeError("Invalid or unsupported " + report.engine + " report");
  const findings = parsed.envelope;
  return {
    findings,
    decision: decideWithGate(
      [{ engine: report.engine, status: "completed", findings }],
      { gate, enforce: true },
    ),
  };
}
