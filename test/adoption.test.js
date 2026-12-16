// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: verify all declared repositories using offline protection evidence.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRANCH_PATTERN } from "../hooks/branch-name.js";
import { policy, gaps } from "../scripts/adoption-policy.js";

test("[GOV-181] enforce branch parity and protected main in both namespaces", () => {
  const evidence = Object.fromEntries(
    Object.entries(policy).map(([slug, checks]) => [
      slug,
      {
        branch: "main",
        checks,
        pr: true,
        queue: true,
        noBypass: true,
        noForce: true,
        noDelete: true,
        jira: BRANCH_PATTERN,
      },
    ]),
  );
  assert.deepEqual(gaps(evidence), []);
  for (const [input, status] of /** @type {const} */ ([
    [JSON.stringify(evidence), 0],
    ["{}", 1],
  ])) {
    const result = spawnSync(process.execPath, ["scripts/adoption.js"], {
      input,
      encoding: "utf8",
    });
    assert.equal(result.status, status, result.stderr);
    if (status) assert.match(result.stderr, /Incomplete protection/);
  }
  for (const slug of [
    "buildproveship/buildproveship",
    "pamirascent/code-governance",
  ]) {
    const row = evidence[slug];
    assert.ok(row);
    for (const change of [
      { branch: "dev" },
      { checks: row.checks.slice(1) },
      { jira: ".*" },
      { pr: false },
      { queue: false },
      { noBypass: false },
      { noForce: false },
      { noDelete: false },
    ]) {
      assert.deepEqual(gaps({ ...evidence, [slug]: { ...row, ...change } }), [
        slug,
      ]);
    }
    assert.ok(gaps({}).includes(slug));
  }
});
