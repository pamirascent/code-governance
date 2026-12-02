// Classification: unit; the pre-push branch-name and release-tag patterns in hooks/branch-name.js; Not Reviewed.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAllowedBranch,
  isLongLivedBranch,
  isReleaseTag,
  newerReleaseTag,
} from "../hooks/branch-name.js";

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

test("environment and release branches are long-lived and never allowed (RRDPLAT-190)", () => {
  for (const branch of [
    "develop",
    "dev",
    "uat",
    "staging",
    "prod",
    "production",
    "master",
    "release/1.4",
    "release-2026-12",
  ]) {
    assert.equal(isLongLivedBranch(branch), true, branch);
    assert.equal(isAllowedBranch(branch), false, branch);
  }
  assert.equal(isLongLivedBranch("feature/RRDSCRUM-99-uat-fix"), false);
});

test("release tags are vX.Y.Z or <package>@X.Y.Z (RRDPLAT-190)", () => {
  for (const tag of [
    "v14.4.2",
    "v1.5.0-rc.1",
    "@buildproveship/ui-web@2.0.0",
    "@buildproveship/tokens@2.0.0",
  ]) {
    assert.equal(isReleaseTag(tag), true, tag);
  }
  for (const tag of [
    "14.4.2",
    "v1.4",
    "uat-latest",
    "prod",
    "v1.4.0.1",
    "release-1",
  ]) {
    assert.equal(isReleaseTag(tag), false, tag);
  }
});

test("a release tag never goes backwards, per package (RRDPLAT-190)", () => {
  const existing = [
    "v14.4.2",
    "v14.5.1",
    "v15.0.0-rc.1",
    "@buildproveship/ui-web@2.1.0",
    "@buildproveship/tokens@3.0.0",
  ];
  assert.equal(newerReleaseTag("v14.5.0", existing), "v14.5.1");
  assert.equal(newerReleaseTag("v14.5.1", existing), undefined);
  assert.equal(newerReleaseTag("v14.5.2", existing), undefined);
  assert.equal(newerReleaseTag("v14.6.0", ["v14.6.0", ...existing]), undefined);
  // A pre-release does not block the stable version, and other packages' tags do not count.
  assert.equal(newerReleaseTag("v15.0.0", existing), undefined);
  assert.equal(
    newerReleaseTag("@buildproveship/ui-web@2.0.5", existing),
    "@buildproveship/ui-web@2.1.0",
  );
  assert.equal(
    newerReleaseTag("@buildproveship/ui-web@2.2.0", existing),
    undefined,
  );
});
