import { existsSync } from "node:fs";
import { join } from "node:path";
import { isReleaseTag, newerReleaseTag, tagNameError } from "./branch-name.js";
import { extensionCommands } from "./extend.js";
import { isHostedMergeGate, recordPassed } from "./hosted-check.js";
import { runScriptCommand } from "./package-manager.js";
import { capture, reportTime, run, withoutGitEnv } from "./run.js";

const HOSTED_BUDGET_SECONDS = 2;
const LOCAL_CHECK_BUDGET_SECONDS = 600;
const ZERO_SHA = /^0+$/;

/**
 * Pre-push hook:
 * - On `hosted-merge-gate` repos (thin industry-standard < 2 s gate): blocks direct pushes to `main`, rejects
 *   configured `buildproveship-hooks.pre-push` extension arrays, and protects immutable/ordered semver release tags on
 *   `origin/main`. Full lint, typecheck, guardrails, and tests run in GitHub Actions Cloud CI and are enforced by
 *   GitHub Branch Protection (RRDPLAT-533).
 * - On repos without a verified `hosted-merge-gate`, still runs the lock-free local `check` script on clean `HEAD`
 *   branch pushes until Cloud PR CI and required status checks are enabled.
 * `refs` is what git writes to the hook's stdin: "<local ref> <local sha> <remote ref> <remote sha>" per line.
 * @param {string} root the repo root
 * @param {string} refs
 * @param {string} [remote] the push remote name
 * @param {string} [url] the push destination URL
 */
export function prePush(root, refs, remote = "", url = "") {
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
    const targetRemote = remote || "origin";
    const fetched = run("git", ["fetch", "--quiet", targetRemote, "main"], {
      cwd: root,
    });
    if (fetched !== 0) {
      console.error(
        `pre-push: could not fetch ${targetRemote}/main, so release-tag ancestry cannot be verified.`,
      );
      return 1;
    }
    const remoteTags = capture(
      "git",
      ["ls-remote", "--tags", "--refs", targetRemote],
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
        ["merge-base", "--is-ancestor", `${localSha}^{commit}`, "FETCH_HEAD"],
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

  const branchPushes = pushes.filter(
    ({ localSha, remoteRef }) =>
      remoteRef.startsWith("refs/heads/") && !ZERO_SHA.test(localSha),
  );
  let ranLocalCheck = false;
  if (branchPushes.length > 0 && !isHostedMergeGate(root, remote, url)) {
    const dirty = capture("git", ["status", "--porcelain"], { cwd: root });
    if (dirty.status !== 0 || dirty.stdout.trim()) {
      console.error(
        "pre-push: the working tree has uncommitted changes, so the local check would not test what you are pushing. Commit or stash them before pushing.",
      );
      return 1;
    }
    const head = capture("git", ["rev-parse", "--verify", "HEAD^{commit}"], {
      cwd: root,
    });
    const headSha = head.stdout.trim();
    if (
      head.status !== 0 ||
      branchPushes.some(({ localSha }) => localSha !== headSha)
    ) {
      console.error(
        "pre-push: you are pushing a commit other than checked-out HEAD, so the local check would test the wrong tree. Check out that branch or push HEAD.",
      );
      return 1;
    }
    ranLocalCheck = true;
    const check = runScriptCommand(root, "check");
    const status = run(check.command, check.args, {
      cwd: root,
      env: withoutGitEnv(process.env),
    });
    if (status !== 0) return status;
    recordPassed(headSha);
  }

  reportTime(
    "pre-push",
    startedAt,
    ranLocalCheck ? LOCAL_CHECK_BUDGET_SECONDS : HOSTED_BUDGET_SECONDS,
  );
  return 0;
}
