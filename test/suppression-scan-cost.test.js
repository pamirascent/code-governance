// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the suppression-without-reason / argv-index rule stays linear in a big repo; it does not re-check findings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rules } from "../guardrails/rules.js";

// RRDSCRUM-948 (1 Dec 2026): the rule parsed every JS/TS file into a syntax tree and, for each directive, sliced the
// file once per comment to find line numbers. On buildproveship (2,845 files, 64 with a directive) it took 8.5 s and
// peaked guardrails at 1.5 GB against a 1,000 MB budget. The old code needs about 9 s for the first case below and
// minutes for the second; the fixed code needs well under a second for each.
const found = rules.find((r) => r.name === "suppressionsAndArgv");
assert.ok(found, "suppressionsAndArgv is in the rule list");
const rule = found;
const limitMs = 5000;

/** @param {Record<string, string>} files */
function run(files) {
  const paths = Object.keys(files);
  const repo = {
    paths,
    tracked: paths,
    read: (/** @type {string} */ p) => files[p] ?? "",
  };
  const started = performance.now();
  const findings = rule(repo, {});
  return { findings, ms: performance.now() - started };
}

test("files that cannot hold a directive are not parsed", () => {
  const generated = `export const v = [${Array.from(
    { length: 4000 },
    (_, i) => `{ id: ${String(i)}, name: "n${String(i)}", half: (x) => x / 2 }`,
  ).join(",\n")}];\n`;
  /** @type {Record<string, string>} */
  const files = {};
  for (let i = 0; i < 100; i++) files[`generated/v${String(i)}.js`] = generated;
  const { findings, ms } = run(files);
  assert.deepEqual(findings, []);
  assert.ok(
    ms < limitMs,
    `took ${String(Math.round(ms))} ms on 100 generated files`,
  );
});

test("line numbers are found once per file, not once per comment per directive", () => {
  const explained =
    "// eslint-disable-next-line no-console -- prints the report\nconsole.log(1);\n";
  const unexplained =
    "// eslint-disable-next-line no-console\nconsole.log(2);\n";
  const { findings, ms } = run({
    "src/report.ts": explained.repeat(3000) + unexplained,
  });
  assert.deepEqual(
    findings.map((f) => `${f.rule}:${String(f.line)}`),
    ["suppression-without-reason:6001"],
  );
  assert.ok(
    ms < limitMs,
    `took ${String(Math.round(ms))} ms on 3,001 directives`,
  );
});
