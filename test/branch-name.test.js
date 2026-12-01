// Classification: unit; the pre-push branch-name patterns in hooks/branch-name.js; Not Reviewed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowedBranch } from "../hooks/branch-name.js";

test("a new branch needs a Jira branch name", () => {
  for (const branch of [
    "feature/RRDSCRUM-99-demo",
    "feature/RRDPLAT-181",
    "bugfix/RRDSCRUM-920-reset-step",
    "hotfix/RRDTM-7-login",
    "renovate/node-24.x",
    "dependabot/npm_and_yarn/vite-7.0.1",
  ]) {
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
    assert.equal(isAllowedBranch(branch), false, branch);
  }
});
