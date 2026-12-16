// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: verify all declared repositories using offline protection evidence.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BRANCH_PATTERN } from "../hooks/branch-name.js";
import { policy, gaps } from "../scripts/adoption.js";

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
