import { existsSync } from "node:fs";
import { join } from "node:path";
import { isReleaseTag, newerReleaseTag, tagNameError } from "./branch-name.js";
import { extensionCommands } from "./extend.js";
import { capture, reportTime, run } from "./run.js";

const BUDGET_SECONDS = 2;
const ZERO_SHA = /^0+$/;

/**
 * Thin industry-standard pre-push hook (< 2 s): blocks direct pushes to `main` and protects immutable release tags
 * (cannot delete, move, push non-semver or out-of-order tags, or tag commits not on `origin/main`). Ordinary branch
 * pushes never fetch or run local checks; full lint, typecheck, guardrails, and tests run in GitHub Actions Cloud CI
 * and are enforced by GitHub Branch Protection (RRDPLAT-533). `refs` is what git writes to the hook's stdin:
 * "<local ref> <local sha> <remote ref> <remote sha>" per line.
 * @param {string} root the repo root
 * @param {string} refs
 */
export function prePush(root, refs) {
  const startedAt = Date.now();
  const pushes = refs
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [, localSha = "", remoteRef = "", remoteSha = ""] = line.split(" ");
      return { localSha, remoteRef, remoteSha };
    });

  if (pushes.some((push) => push.remoteRef === "refs/heads/main")) {
    console.error(
      "pre-push: direct pushes to main are blocked. Push a branch and open a pull request.",
    );
    return 1;
  }

  if (
    existsSync(join(root, "package.json")) &&
    extensionCommands(root, "pre-push").length > 0
  ) {
    console.error(
      'pre-push: package.json configures "buildproveship-hooks"."pre-push" commands, which thin pre-push hooks no longer run. Move those checks into GitHub Actions Cloud CI (.github/workflows/pr.yml) or npm scripts and remove "buildproveship-hooks"."pre-push".',
    );
    return 1;
  }

  const tagPushes = pushes.filter(({ remoteRef }) =>
    remoteRef.startsWith("refs/tags/"),
  );
  // Release tags never move, are never deleted, and must point at a commit on origin/main (RRDPLAT-190).
  for (const { localSha, remoteRef, remoteSha } of tagPushes) {
    const tag = remoteRef.replace(/^refs\/tags\//, "");
    if (ZERO_SHA.test(localSha)) {
      console.error(
        `pre-push: release tag "${tag}" cannot be deleted. Fix forward with a new patch tag.`,
      );
      return 1;
    }
    if (!ZERO_SHA.test(remoteSha)) {
      console.error(
        `pre-push: tag "${tag}" already exists and release tags never move. Fix forward with a new patch tag.`,
      );
      return 1;
    }
    if (!isReleaseTag(tag)) {
      console.error(`pre-push: ${tagNameError(tag)}`);
      return 1;
    }
  }

  if (tagPushes.length > 0) {
    const fetched = run("git", ["fetch", "--quiet", "origin", "main"], {
      cwd: root,
    });
    if (fetched !== 0) {
      console.error(
        "pre-push: could not fetch origin/main, so release-tag ancestry cannot be verified.",
      );
      return 1;
    }
    const remoteTags = capture(
      "git",
      ["ls-remote", "--tags", "--refs", "origin"],
      { cwd: root },
    );
    if (remoteTags.status !== 0) {
      console.error(
        "pre-push: could not list the remote tags, so the release order check cannot run.",
      );
      return 1;
    }
    const existingTags = remoteTags.stdout
      .split("\n")
      .map((line) => line.split("refs/tags/")[1] ?? "")
      .filter(Boolean);
    for (const { localSha, remoteRef } of tagPushes) {
      const onMain = capture(
        "git",
        ["merge-base", "--is-ancestor", `${localSha}^{commit}`, "origin/main"],
        { cwd: root },
      );
      if (onMain.status !== 0) {
        console.error(
          "pre-push: a release tag must point at a commit on origin/main. Merge first, then tag main.",
        );
        return 1;
      }
      const tag = remoteRef.replace(/^refs\/tags\//, "");
      const newer = newerReleaseTag(tag, existingTags);
      if (newer) {
        console.error(
          `pre-push: ${newer} is already released, so ${tag} would go backwards. Release the next version after ${newer} instead.`,
        );
        return 1;
      }
    }
  }

  reportTime("pre-push", startedAt, BUDGET_SECONDS);
  return 0;
}
