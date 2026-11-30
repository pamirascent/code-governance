import { readFileSync } from "node:fs";
import { join } from "node:path";
import { branchNameError, isAllowedBranch } from "./branch-name.js";
import { isDocsOnly } from "./paths.js";
import { capture, reportTime, run, withoutGitEnv } from "./run.js";

const BUDGET_SECONDS = 120;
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

  // -z keeps file names exact (no quoting of non-ASCII names); --no-renames lists both ends of a move. Three dots: the
  // merge base, so main's newer commits never count as this branch's (RRDPLAT-180).
  const diff = capture(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", `origin/main...${head}`],
    { cwd: root },
  );
  if (diff.status !== 0) {
    console.error(`pre-push: could not inspect changed files: ${diff.stderr}`);
    return 1;
  }
  const changed = diff.stdout.split("\0").filter(Boolean);
  if (changed.length === 0 || isDocsOnly(changed)) {
    reportTime("pre-push", startedAt, BUDGET_SECONDS);
    return 0;
  }

  const scripts = readScripts(root);
  const scriptOptions = { cwd: root, env: withoutGitEnv(process.env) };
  if (
    scripts["typecheck"] &&
    run("npm", ["run", "--silent", "typecheck"], scriptOptions) !== 0
  )
    return 1;

  // Affected tests: the repo's `test:affected` script gets the changed files; vitest has this built in
  // (`vitest related`). A repo with neither runs its whole `test` script, which must fit the budget.
  let tests = 0;
  if (scripts["test:affected"]) {
    tests = run(
      "npm",
      ["run", "--silent", "test:affected", "--", ...changed],
      scriptOptions,
    );
  } else if (scripts["test"]) {
    tests = run("npm", ["run", "--silent", "test"], scriptOptions);
  }
  reportTime("pre-push", startedAt, BUDGET_SECONDS);
  return tests === 0 ? 0 : 1;
}
