/*
Test classification: contract
Review status: Not Reviewed
Evidence: synthetic
Scope: Verifies offline line and branch denominators, provenance, and new-code gate decisions.
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCoverageDetail } from "../src/coverage-detail.js";
import { evaluateMeasureGate } from "../src/quality-measures.js";
import { loadGate } from "../src/quality-gate.js";
import { parseJscpdReport } from "../src/duplication.js";
const head = "a".repeat(40),
  base = "b".repeat(40);
const ctx = {
  files: ["a.js"],
  sources: { "a.js": "x\ny" },
  pathRoot: "/repo",
  commitSha: head,
  reportCommitSha: head,
};
const lcov =
  "SF:a.js\nDA:1,2\nDA:2,0\nBRDA:1,0,0,1\nBRDA:1,0,1,-\nLF:2\nLH:1\nend_of_record";
const xml =
  '<coverage><class filename="a.js"><lines><line number="1" hits="2" branch="true" condition-coverage="50% (1/2)"/><line number="2" hits="0"/></lines></class></coverage>';
const v8 = JSON.stringify({
  result: [
    {
      url: "file:///repo/a.js",
      functions: [
        {
          ranges: [
            { startOffset: 0, endOffset: 3, count: 2 },
            { startOffset: 2, endOffset: 3, count: 0 },
          ],
        },
      ],
    },
  ],
});
await test("BPSCQ-5 line hits, branch denominators, stale and partial evidence", () => {
  for (const [format, text] of [
    ["lcov", lcov],
    ["cobertura", xml],
    ["v8", v8],
  ] as const) {
    const detail = parseCoverageDetail(text, format, ctx);
    assert.equal(detail.state, "complete");
    assert.deepEqual(detail.lines, { covered: 1, total: 2 });
    assert.deepEqual(detail.files[0].lineHits, { 1: 2, 2: 0 });
    assert.equal(detail.branches?.total, format === "v8" ? 0 : 2);
    assert.equal(
      parseCoverageDetail(text, format, { ...ctx, reportCommitSha: base })
        .state,
      "stale",
    );
    assert.equal(
      parseCoverageDetail(text, format, { ...ctx, files: ["a.js", "b.js"] })
        .state,
      "partial",
    );
  }
});
await test("BPSCQ-5 malformed, truncated and mismatched evidence cannot pass", () => {
  for (const [format, text] of [
    ["lcov", lcov.replace("LF:2", "LF:1")],
    ["lcov", lcov.slice(0, -1)],
    ["cobertura", "<!DOCTYPE coverage>" + xml],
    ["cobertura", xml.replace("1/2", "3/2")],
    ["v8", v8.replace("file:///repo", "file:///other")],
  ] as const)
    assert.equal(parseCoverageDetail(text, format, ctx).state, "invalid");
});
await test("BPSCQ-5 gates enforce new lines and flag stale duplication", async () => {
  const policy = await loadGate();
  const diff = {
    baseCommitSha: base,
    headCommitSha: head,
    files: [{ path: "a.js", status: "added" as const, lines: [1, 2] }],
  };
  const duplication = parseJscpdReport(
    JSON.stringify({
      statistics: {
        total: { lines: 2, sources: 1, clones: 0 },
        formats: { javascript: { lines: 2, sources: 1, clones: 0 } },
      },
      duplicates: [],
    }),
    { ...ctx, reportCommitSha: base },
  );
  const run = {
    diff,
    referenceCommitSha: base,
    headCommitSha: head,
    coverage: parseCoverageDetail(lcov, "lcov", ctx),
    duplication,
  };
  assert.equal(duplication.state, "stale");
  assert.ok(evaluateMeasureGate(policy, run).decision.wouldFail);
  const passing = {
    ...policy,
    newCodeCoverage: { minPercent: 50, onUnknown: "fail" },
  };
  assert.equal(evaluateMeasureGate(passing, run).decision.wouldFail, false);
  assert.ok(
    evaluateMeasureGate(
      { ...passing, newCodeDuplication: { maxPercent: 3, onUnknown: "fail" } },
      run,
    ).decision.wouldFail,
  );
  assert.throws(() => evaluateMeasureGate({ ...policy, extra: true }, run));
});
await test("V8 requires full offsets, resolves renamed files and skips exclusions before source lookup", () => {
  assert.equal(
    parseCoverageDetail(v8, "v8", { ...ctx, sources: { "a.js": "x\ny\nz" } })
      .state,
    "invalid",
  );
  assert.equal(
    parseCoverageDetail(v8, "v8", {
      ...ctx,
      files: ["b.js"],
      renames: { "a.js": "b.js" },
      sources: { "b.js": "x\ny" },
    }).state,
    "complete",
  );
  assert.deepEqual(
    parseCoverageDetail(v8, "v8", { ...ctx, exclusions: ["a.js"], sources: {} })
      .excluded,
    ["a.js"],
  );
});
await test("Thresholds compare full precision before display rounding", async () => {
  const policy = await loadGate();
  const coverage = parseCoverageDetail(
    "SF:a.js\nDA:1,1\nDA:2,1\nDA:3,0\nend_of_record",
    "lcov",
    ctx,
  );
  const result = evaluateMeasureGate(
    { ...policy, newCodeCoverage: { minPercent: 66.67, onUnknown: "fail" } },
    {
      referenceCommitSha: base,
      headCommitSha: head,
      coverage,
      diff: {
        baseCommitSha: base,
        headCommitSha: head,
        files: [{ path: "a.js", status: "added", lines: [1, 2, 3] }],
      },
    },
  );
  assert.ok(result.decision.wouldFail);
});

await test("Cobertura recognizes class line containers only in a coverage document", () => {
  const body = xml.slice("<coverage>".length, -"</coverage>".length);
  const full =
    "<coverage><sources><source>.</source></sources><packages><package><classes>" +
    body +
    "</classes></package></packages></coverage>";
  assert.deepEqual(parseCoverageDetail(full, "cobertura", ctx).lines, {
    covered: 1,
    total: 2,
  });
  for (const text of [
    "<other>" + body + "</other>",
    "<coverage><other>" + body + "</other></coverage>",
    xml.replace("<lines>", "<other>").replace("</lines>", "</other>"),
    xml.replace(/<lines>.*<\/lines>/, ""),
  ])
    assert.equal(parseCoverageDetail(text, "cobertura", ctx).state, "invalid");
});
