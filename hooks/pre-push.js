import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { branchNameError, isAllowedBranch } from "./branch-name.js";
import { runExtensions } from "./extend.js";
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

  const toCheck = pushes.filter((push) => !ZERO_SHA.test(push.localSha)); // all-zero sha = branch deletion
  if (toCheck.length === 0) return 0;

  // Only a branch new to the remote (all-zero remote sha) must follow the Jira naming, so branches pushed before the
  // rule keep working (RRDPLAT-181).
  for (const { remoteRef, remoteSha } of toCheck) {
    const branch = remoteRef.replace(/^refs\/heads\//, "");
    if (
      remoteRef.startsWith("refs/heads/") &&
      ZERO_SHA.test(remoteSha) &&
      !isAllowedBranch(branch)
    ) {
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

  for (const { localSha } of toCheck) {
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

  // The gate (owner CI decision, 1 Dec 2026, RRDPLAT-187): there is no pull-request CI, so the repo's own
  // `npm run check` runs here, on the commit being pushed, and a push that fails it never leaves the Mac.
  const scriptOptions = { cwd: root, env: withoutGitEnv(process.env) };
  const extended = runExtensions(root, "pre-push", scriptOptions);
  if (extended !== 0) return extended;
  if (!readScripts(root)["check"]) {
    console.error(
      'pre-push: package.json has no "check" script. Add one that runs every check the repo needs (for example "npm run lint && npm run typecheck && npm test"); pre-push runs it as the gate.',
    );
    return 1;
  }
  const checked = run("npm", ["run", "--silent", "check"], scriptOptions);
  reportTime("pre-push", startedAt, BUDGET_SECONDS);
  if (checked !== 0) return 1;
  recordPassed(head);
  return 0;
}

/**
 * Where pre-push records each commit that passed `npm run check` on this machine, one SHA per line. With no
 * pull-request CI this is the merge evidence: a merge guard allows a PR only when its head SHA is listed here
 * (owner CI decision, 1 Dec 2026, RRDPLAT-187). `BPS_PREPUSH_PASSED_FILE` overrides the path (tests).
 * @returns {string}
 */
export function passedRecordPath() {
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
