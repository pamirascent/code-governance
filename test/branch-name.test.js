// Classification: integration; the branch-name shell step of both workflows, run with synthetic event values; Not Reviewed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import {
  BRANCH_PATTERN,
  EXEMPT_PATTERN,
  GRANDFATHER_CUTOFF,
  isAllowedBranch,
} from "../hooks/branch-name.js";

/** @param {string} name */
const workflow = (name) =>
  parse(
    readFileSync(
      new URL(`../.github/workflows/${name}`, import.meta.url),
      "utf8",
    ),
  );
/** @param {{ name?: string }} step */
const isBranchStep = (step) => step.name === "Branch name follows Jira";
const ciStep = workflow("reusable-ci.yml").jobs.ci.steps.find(isBranchStep);
const sharedStep = workflow("reusable-branch-name.yml").jobs[
  "branch-name"
].steps.find(isBranchStep);
const ownStep = workflow("pr.yml").jobs.ci.steps.find(isBranchStep);

test("all three workflows run the same branch-name script, with the hook's patterns and cut-off", () => {
  assert.ok(ciStep, "reusable-ci.yml has the branch-name step");
  assert.ok(sharedStep, "reusable-branch-name.yml has the branch-name step");
  assert.ok(ownStep, "this repo's pr.yml has the branch-name step");
  for (const step of [sharedStep, ownStep]) {
    assert.equal(step.run, ciStep.run);
    assert.deepEqual(step.env, ciStep.env);
  }
  assert.ok(ciStep.run.includes(`pattern='${BRANCH_PATTERN}'`));
  assert.ok(ciStep.run.includes(`exempt='${EXEMPT_PATTERN}'`));
  assert.ok(ciStep.run.includes(`cutoff='${GRANDFATHER_CUTOFF}'`));
});

/** @param {Record<string, string>} env */
function check(env) {
  return spawnSync("bash", ["-c", ciStep.run], {
    encoding: "utf8",
    env: { PATH: process.env["PATH"], EVENT: "pull_request", ...env },
  });
}

test("a new pull request needs a Jira branch name", () => {
  const opened = "2026-12-02T09:00:00Z";
  for (const branch of [
    "feature/RRDSCRUM-99-demo",
    "feature/RRDPLAT-181",
    "bugfix/RRDSCRUM-920-reset-step",
    "hotfix/RRDTM-7-login",
    "renovate/node-24.x",
    "dependabot/npm_and_yarn/vite-7.0.1",
  ]) {
    const result = check({ BRANCH: branch, OPENED: opened });
    assert.equal(result.status, 0, `${branch}: ${result.stdout}`);
    assert.equal(isAllowedBranch(branch), true, branch);
  }
  for (const branch of [
    "claude/reset-weak-password-stays",
    "rrdplat-177-hermetic",
    "feature/rrdscrum-99-demo",
    "feature/demo",
    "RRDSCRUM-99-demo",
    "feature/RRDSCRUM-99-demo with space",
  ]) {
    const result = check({ BRANCH: branch, OPENED: opened });
    assert.notEqual(result.status, 0, branch);
    assert.match(result.stdout, /not named after its Jira ticket/);
    assert.equal(isAllowedBranch(branch), false, branch);
  }
});

test("pull requests opened before the cut-off, merge-queue and push runs are not blocked", () => {
  const before = check({
    BRANCH: "claude/reset-weak-password-stays",
    OPENED: "2026-11-30T13:00:00Z",
  });
  assert.equal(before.status, 0);
  assert.match(before.stdout, /opened before/);
  assert.equal(
    check({ BRANCH: "", EVENT: "merge_group", OPENED: "" }).status,
    0,
  );
  assert.equal(check({ BRANCH: "", EVENT: "push", OPENED: "" }).status, 0);
});
