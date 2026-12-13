/*
Test classification: contract
Review status: Not Reviewed
Evidence: synthetic
Scope: Checks source-free Gitleaks identities for repeated and moved findings.
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRuns } from "../src/unified-findings.js";
import {
  importScannerReport,
  customerRules,
} from "../src/approved-scanners.js";
import { gitleaksVersion } from "../src/gitleaks-adapter.js";
import { scopeFromEnvironment } from "../src/quality-scan-run.js";

function scan(ranges: number[][], source = "a b c d e f\nnext") {
  const scope = scopeFromEnvironment({}, "d".repeat(40));
  const files = { "sample.txt": source };
  const raw = JSON.stringify(
    ranges.map(([StartColumn, EndColumn, EndLine]) => ({
      StartColumn,
      EndColumn,
      EndLine,
      StartLine: 1,
      RuleID: "example",
      File: "sample.txt",
      Secret: "REDACTED",
    })),
  );
  const report = importScannerReport({
    engine: "gitleaks",
    version: gitleaksVersion,
    scope,
    files,
    raw,
    rulesetVersion: customerRules.gitleaks,
    configVersion: "default",
    pathRoot: "/",
  });
  return { scope, files, results: [report] };
}
await test("Gitleaks identity distinguishes every range coordinate without depending on source", () => {
  const same = [1, 2, 1],
    original = [5, 7, 1];
  const baseline = scan([same, original]);
  for (const moved of [
    [6, 7, 1],
    [5, 8, 1],
    [5, 7, 2],
  ]) {
    const delta = compareRuns(baseline, scan([moved, same]));
    assert.deepEqual(
      [delta.new.length, delta.fixed.length, delta.unchanged.length],
      [1, 1, 1],
    );
    assert.equal(delta.unchanged[0].range.startColumn, 1);
  }
  const control = compareRuns(
    baseline,
    scan([original, same], "different text\nother"),
  );
  assert.equal(control.unchanged.length, 2);
});
