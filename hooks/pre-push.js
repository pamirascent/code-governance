import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  MAX_BRANCH_AGE_DAYS,
  branchNameError,
  isAllowedBranch,
  isReleaseTag,
  newerReleaseTag,
  tagNameError,
} from "./branch-name.js";
import { lowerPriority, withCheckLock } from "./check-lock.js";
import { runExtensions } from "./extend.js";
import { hostedPushCommand } from "./hosted-check.js";
import { runScriptCommand } from "./package-manager.js";
import { capture, reportTime, run, withoutGitEnv } from "./run.js";

const BUDGET_SECONDS = 600;
const ZERO_SHA = /^0+$/;

/**
 * @param {string} root
 * @returns {Record<string, string>} package.json scripts
 */
function readScripts(root) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  return pkg.scripts ?? {};
}

/**
 * Block pushes that would skip the rules in "How we work". `refs` is what git writes to the hook's stdin:
 * "<local ref> <local sha> <remote ref> <remote sha>" per line.
 * @param {string} root the repo root
 * @param {string} refs
 * @param {string} remote the actual push remote name
 * @param {string} url the actual push destination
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

  // Release tags never move and are never deleted: an environment runs exactly the commit its tag named (RRDPLAT-190).
  for (const { localSha, remoteRef, remoteSha } of pushes) {
    if (!remoteRef.startsWith("refs/tags/")) continue;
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

  const toCheck = pushes.filter((push) => !ZERO_SHA.test(push.localSha)); // all-zero sha = branch deletion
  if (toCheck.length === 0) return 0;

  // Every pushed branch follows the Jira naming (RRDPLAT-181), and none is a long-lived branch next to main (RRDPLAT-190).
  for (const { remoteRef } of toCheck) {
    const branch = remoteRef.replace(/^refs\/heads\//, "");
    if (remoteRef.startsWith("refs/heads/") && !isAllowedBranch(branch)) {
      console.error(`pre-push: ${branchNameError(branch)}`);
      return 1;
    }
  }

  // Fetch first: the rebase check is only true against the latest main.
  const fetched = run("git", ["fetch", "--quiet", "origin", "main"], {
    cwd: root,
  });
  if (fetched !== 0) {
    console.error(
      "pre-push: could not fetch origin/main, so the rebase check cannot run.",
    );
    return 1;
  }

  for (const { localSha, remoteRef } of toCheck) {
    if (remoteRef.startsWith("refs/tags/")) {
      // A release is a tag on main: the tagged commit must already be on origin/main.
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
      const remoteTags = capture(
        "git",
        ["ls-remote", "--tags", "--refs", "origin"],
        {
          cwd: root,
        },
      );
      if (remoteTags.status !== 0) {
        console.error(
          "pre-push: could not list the remote tags, so the release order check cannot run.",
        );
        return 1;
      }
      const newer = newerReleaseTag(
        tag,
        remoteTags.stdout
          .split("\n")
          .map((line) => line.split("refs/tags/")[1] ?? "")
          .filter(Boolean),
      );
      if (newer) {
        console.error(
          `pre-push: ${newer} is already released, so ${tag} would go backwards. Release the next version after ${newer} instead.`,
        );
        return 1;
      }
      continue;
    }
    const stale = capture(
      "git",
      ["merge-base", "--is-ancestor", "origin/main", localSha],
      { cwd: root },
    );
    if (stale.status !== 0) {
      console.error(
        "pre-push: the branch is not rebased on the latest origin/main. Run: git rebase origin/main",
      );
      return 1;
    }
    if (remoteRef.startsWith("refs/heads/") && isBotBranch(remoteRef)) continue;
    const ageError = branchAgeError(root, localSha);
    if (ageError) {
      console.error(`pre-push: ${ageError}`);
      return 1;
    }
  }

  // The scripts below run in this working tree, so they can only vouch for the commit that is checked out.
  const head = capture("git", ["rev-parse", "HEAD"], {
    cwd: root,
  }).stdout.trim();
  for (const { localSha } of toCheck) {
    const tip = capture("git", ["rev-parse", `${localSha}^{commit}`], {
      cwd: root,
    }).stdout.trim();
    if (tip !== head) {
      console.error(
        "pre-push: push the branch that is checked out, one branch at a time (tests run on the working tree, which must be the commit being pushed).",
      );
      return 1;
    }
  }
  const status = capture(
    "git",
    ["status", "--porcelain", "--untracked-files=no"],
    {
      cwd: root,
    },
  );
  if (status.status !== 0) {
    console.error(
      `pre-push: could not inspect the working tree: ${status.stderr}`,
    );
    return 1;
  }
  if (status.stdout.trim()) {
    console.error(
      "pre-push: tracked files have uncommitted changes, so the tests would not match the commit being pushed. Commit or stash them.",
    );
    return 1;
  }

  // Full local checking remains the default. Only an enforced hosted gate can take over ordinary branch pushes.
  const scriptOptions = { cwd: root, env: withoutGitEnv(process.env) };
  const extended = runExtensions(root, "pre-push", scriptOptions);
  if (extended !== 0) return extended;
  const scripts = readScripts(root);
  if (!scripts["check"]) {
    console.error(
      'pre-push: package.json has no "check" script. Add one that runs every check the repo needs (for example "npm run lint && npm run typecheck && npm test"); pre-push runs it as the gate.',
    );
    return 1;
  }
  const quick = toCheck.every(({ remoteRef }) =>
    remoteRef.startsWith("refs/heads/"),
  )
    ? hostedPushCommand(root, remote, url, scripts["check:push"])
    : undefined;
  if (quick) {
    const checked = run(quick.command, quick.args, scriptOptions);
    reportTime("pre-push", startedAt, BUDGET_SECONDS);
    // Hosted checks gate the merge; a quick check is not a full local pass.
    return checked;
  }
  const checked = withCheckLock(
    `pre-push ${root}`,
    (env) => {
      lowerPriority(env);
      const check = runScriptCommand(root, "check", { silent: true });
      return run(check.command, check.args, { cwd: root, env });
    },
    { env: scriptOptions.env },
  );
  reportTime("pre-push", startedAt, BUDGET_SECONDS);
  if (checked !== 0) return 1;
  recordPassed(head);
  return 0;
}

/** @param {string} remoteRef */
function isBotBranch(remoteRef) {
  return /^refs\/heads\/(renovate|dependabot)\//.test(remoteRef);
}

/**
 * Short-lived branches (trunk-based development, RRDPLAT-190): a branch merges into main within days, so a push that
 * still carries a commit older than MAX_BRANCH_AGE_DAYS is refused. Split the work into smaller pull requests, or merge
 * what is done behind a feature flag. Author dates survive a rebase, so a rebase does not reset the clock.
 * @param {string} root
 * @param {string} sha the commit being pushed
 * @returns {string | undefined} why the branch is too old; undefined when it is fine
 */
function branchAgeError(root, sha) {
  const dates = capture(
    "git",
    ["log", "--format=%at", "--no-merges", `origin/main..${sha}`],
    { cwd: root },
  );
  if (dates.status !== 0) return undefined;
  const oldest = Math.min(
    ...dates.stdout
      .split("\n")
      .filter(Boolean)
      .map((seconds) => Number(seconds) * 1000),
  );
  if (!Number.isFinite(oldest)) return undefined;
  const days = Math.floor((Date.now() - oldest) / 86_400_000);
  if (days <= MAX_BRANCH_AGE_DAYS) return undefined;
  return `the branch carries a commit from ${days} days ago, and branches live at most ${MAX_BRANCH_AGE_DAYS} days (trunk-based development, RRDPLAT-190). Merge what is done behind a feature flag and start a new branch from main for the rest.`;
}

/**
 * Where pre-push records each commit that passed `npm run check` on this machine, one SHA per line. With no
 * pull-request CI this is the merge evidence: a merge guard allows a PR only when its head SHA is listed here
 * (owner CI decision, 1 Dec 2026, RRDPLAT-187). `BPS_PREPUSH_PASSED_FILE` overrides the path (tests).
 * @returns {string}
 */
function passedRecordPath() {
  return (
    process.env["BPS_PREPUSH_PASSED_FILE"] ??
    join(homedir(), ".cache", "bps-prepush-passed")
  );
}

/** @param {string} sha */
function recordPassed(sha) {
  const file = passedRecordPath();
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${sha}\n`);
}
