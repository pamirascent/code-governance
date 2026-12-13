/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: offline imported reports, changed hunks and Check Run annotations.
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateReport } from "../src/report-gate.js";
import { decideWithGate, loadGate } from "../src/quality-gate.js";
import { changedFindings } from "../src/pr-findings.js";
import { parseChangedLines } from "../src/new-code.js";
import {
  artefact,
  fixedReport,
  vulnerableReport,
} from "./osv-adapter-fixtures.js";
import {
  cleanImage,
  vulnerableImage,
  iacMisconfig,
} from "./trivy-adapter-fixtures.js";

const gate = await loadGate();
await test("BPSCQ-1 and BPSCQ-3 apply severity thresholds offline", () => {
  const osv = { engine: "osv", artefactPath: artefact } as const;
  const trivy = { engine: "trivy" } as const;
  for (const report of [
    { ...osv, json: fixedReport },
    { ...trivy, json: cleanImage },
  ])
    assert.equal(evaluateReport(report, gate).decision.exitCode, 0);
  for (const report of [
    { ...osv, json: vulnerableReport },
    { ...trivy, json: vulnerableImage },
    { ...trivy, json: iacMisconfig },
  ]) {
    assert.equal(evaluateReport(report, gate).decision.exitCode, 1);
    assert.throws(() => evaluateReport({ ...report, json: "{}" }, gate));
  }
  assert.equal(
    evaluateReport(
      { ...osv, json: vulnerableReport },
      { ...gate, newIssues: { failOnSeverity: "critical" } },
    ).decision.exitCode,
    0,
  );
});
await test("BPSCQ-20 gate counts only changed ranges, including partial overlaps", () => {
  const files = parseChangedLines(
    "diff --git a/a.tf b/a.tf\n--- a/a.tf\n+++ b/a.tf\n@@ -2 +2 @@\n+++ fake\n@@ -8 +8,2 @@",
  );
  const original = evaluateReport({ engine: "trivy", json: iacMisconfig }, gate)
    .findings[0];
  const findings = [8, 3, 1].map((startLine) => ({
    ...original,
    path: "a.tf",
    nativeSeverity: "HIGH",
    range: { startLine, endLine: startLine + 1, startColumn: 1, endColumn: 2 },
  }));
  const input = { engine: "trivy", status: "completed", findings } as const;
  const { unchangedCount, scoped, annotations } = changedFindings(
    [input],
    files,
    "high",
  );
  assert.equal(unchangedCount, 1);
  assert.equal(decideWithGate(scoped, { gate, enforce: true }).blocking, 2);
  assert.deepEqual(
    annotations.map((a) => a.start_line),
    [2, 8],
  );
  assert.deepEqual(
    annotations,
    changedFindings(
      [{ ...input, findings: findings.slice().reverse() }],
      files,
      "high",
    ).annotations,
  );
});
await test("BPSCQ-1 selects the highest alias severity and anchors file diagnostics to the changed lockfile", () => {
  const report = vulnerableReport
    .replace("HIGH", "CRITICAL")
    .replace("HIGH", "LOW");
  const result = evaluateReport(
    { engine: "osv", json: report, artefactPath: artefact },
    { ...gate, newIssues: { failOnSeverity: "critical" } },
  );
  assert.equal(result.decision.blocking, 1);
  const changed = changedFindings(
    [{ engine: "osv", status: "completed", findings: result.findings }],
    [{ path: artefact, status: "modified", lines: [30] }],
    "high",
  );
  assert.equal(changed.annotations[0].start_line, 30);
});
