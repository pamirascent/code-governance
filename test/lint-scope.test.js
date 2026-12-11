// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: buildproveship-hooks lint on throwaway git repos with a real ESLint run (RRDPLAT-170).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CACHE_LOCATION,
  filesToLint,
  lintScope,
  lintTargets,
} from "../hooks/lint.js";

const cli = fileURLToPath(new URL("../hooks/cli.js", import.meta.url));
const fixtureRoot = mkdtempSync(join(tmpdir(), "config-lint-"));
after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("lint scope", () => {
  test("only a pull request lints changed files", () => {
    assert.equal(lintScope({ GITHUB_EVENT_NAME: "pull_request" }), "changed");
    assert.equal(lintScope({ GITHUB_EVENT_NAME: "push" }), "full");
    assert.equal(lintScope({ GITHUB_EVENT_NAME: "schedule" }), "full");
    assert.equal(lintScope({}), "full");
    assert.equal(
      lintScope({ GITHUB_EVENT_NAME: "pull_request", BPS_LINT_SCOPE: "full" }),
      "full",
    );
  });

  test("targets are the changed lintable files, or everything when config changes", () => {
    assert.deepEqual(lintTargets("full", ["a.ts"]), ["."]);
    assert.deepEqual(lintTargets("changed", ["a.ts", "b.md", "c.mts"]), [
      "a.ts",
      "c.mts",
    ]);
    assert.equal(lintTargets("changed", ["README.md"]), undefined);
    for (const file of [
      "eslint.config.mts",
      "package-lock.json",
      "tsconfig.web.json",
    ])
      assert.deepEqual(lintTargets("changed", ["a.ts", file]), ["."]);
  });
});

/**
 * A repo whose main has one clean and one dirty file, and a branch that changes only `touched`.
 * @param {string} touched
 */
function repoWithBranch(touched) {
  const root = mkdtempSync(join(fixtureRoot, "repo-"));
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  writeFileSync(
    join(root, "eslint.config.js"),
    'export default [{ rules: { "no-debugger": "error" } }];\n',
  );
  writeFileSync(join(root, "old.js"), "debugger;\n"); // already on main: a pull request must not pay for it
  writeFileSync(join(root, "new.js"), "export const x = 1;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "feature");
  writeFileSync(join(root, touched), "debugger;\n");
  git("add", ".");
  git("commit", "-qm", "change");
  return root;
}

/**
 * @param {string} root
 * @param {NodeJS.ProcessEnv} env
 */
function runLint(root, env) {
  return spawnSync(process.execPath, [cli, "lint"], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"] ?? "",
      BPS_CHECK_LOCK_DIR: join(fixtureRoot, "check.lock"),
      ...env,
    },
  });
}

/** @param {{ stdout: string; stderr: string }} result */
const output = (result) => result.stdout + result.stderr;

describe("buildproveship-hooks lint", () => {
  test("a seeded violation in a changed file fails the pull request lint", () => {
    const root = repoWithBranch("new.js");
    const result = runLint(root, { GITHUB_EVENT_NAME: "pull_request" });
    assert.equal(result.status, 1, result.stderr);
    assert.match(output(result), /new\.js/);
    assert.doesNotMatch(output(result), /old\.js/);
    assert.match(result.stderr, /1 changed file\(s\)/);
  });

  test("a pull request does not lint files it did not change", () => {
    const root = repoWithBranch("README.md");
    const result = runLint(root, { GITHUB_EVENT_NAME: "pull_request" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /no changed file needs linting/);
  });

  test("main and nightly lint everything and write the cache", () => {
    const root = repoWithBranch("README.md");
    for (const event of ["push", "schedule"]) {
      const result = runLint(root, { GITHUB_EVENT_NAME: event });
      assert.equal(result.status, 1, result.stderr);
      assert.match(output(result), /old\.js/);
    }
    assert.ok(existsSync(join(root, CACHE_LOCATION)));
  });
});

describe("filesToLint", () => {
  const all = ["new.js", "old.js", "other/a.ts"];
  const pr = { GITHUB_EVENT_NAME: "pull_request" };

  test("a pull request keeps only the files it changed", () => {
    assert.deepEqual(filesToLint(repoWithBranch("new.js"), pr, all), [
      "new.js",
    ]);
  });

  test("a pull request that changes nothing lintable keeps nothing", () => {
    assert.deepEqual(filesToLint(repoWithBranch("README.md"), pr, all), []);
  });

  test("a changed config keeps every file", () => {
    assert.deepEqual(
      filesToLint(repoWithBranch("tsconfig.web.json"), pr, all),
      all,
    );
  });

  test("main, nightly and a repo without origin/main keep every file", () => {
    assert.deepEqual(
      filesToLint(repoWithBranch("new.js"), { GITHUB_EVENT_NAME: "push" }, all),
      all,
    );
    assert.deepEqual(
      filesToLint(mkdtempSync(join(fixtureRoot, "x-")), pr, all),
      all,
    );
  });
});
