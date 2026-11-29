// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the shared CI's runner-memory step, its real shell script run against a fake /proc/meminfo; no runner, GitHub or AWS.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const ci = parse(
  readFileSync(
    new URL("../.github/workflows/reusable-ci.yml", import.meta.url),
    "utf8",
  ),
);
const step = ci.jobs.ci.steps.find(
  (/** @type {{ name?: string }} */ candidate) =>
    candidate.name === "Check runner memory",
);

/**
 * @param {import("node:test").TestContext} t
 * @param {number} memTotalKb
 * @param {string} minGb
 */
function run(t, memTotalKb, minGb) {
  const root = mkdtempSync(join(tmpdir(), "memory fixture "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const meminfo = join(root, "meminfo");
  writeFileSync(meminfo, `MemTotal:       ${memTotalKb} kB\nMemFree: 1 kB\n`);
  // The step reads sysctl on a Mac runner; a fake uname makes it read the fixture on any machine.
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "uname"), "#!/bin/sh\necho Linux\n", { mode: 0o755 });
  return spawnSync("bash", ["-c", step.run], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env["PATH"] ?? ""}`,
      MIN_GB: minGb,
      RUNNER_LABEL: "synthetic-runner",
      MEMINFO: meminfo,
    },
  });
}

test("an 8 GB or 16 GB runner passes and a 4 GB runner fails with a message naming it", (t) => {
  for (const kb of [7_800_000, 16_300_000]) {
    assert.equal(run(t, kb, "7").status, 0);
  }
  for (const kb of [3_900_000]) {
    const result = run(t, kb, "7");
    assert.equal(result.status, 1);
    assert.match(result.stdout, /synthetic-runner/);
    assert.match(result.stdout, /too little memory/);
  }
});

test("a minimum of 0 turns the check off, and the step is skipped for docs-only changes", (t) => {
  assert.equal(run(t, 1_000_000, "0").status, 0);
  assert.equal(step.if, "${{ steps.diff.outputs.docs_only != 'true' }}");
  assert.equal(ci.on.workflow_call.inputs["min-memory-gb"].default, 7);
});
