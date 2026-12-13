// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: shared thin hooks (pre-commit, commit-msg, pre-push, install) and workflows using temporary repositories.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { after, test } from "node:test";
import { parse } from "yaml";
import { capture } from "../hooks/run.js";

const fixtureRoot = mkdtempSync(join(tmpdir(), "config-hooks-"));
after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

const REPO = fileURLToPath(new URL("../", import.meta.url));
const CLI = join(REPO, "hooks/cli.js");
const ZERO = "0".repeat(40);

test("capture reports a command that cannot start without throwing", () => {
  const result = capture("rrdplat111-nonexistent-command", []);
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /ENOENT/);
});

/** Environment for spawned git and hooks: no GIT_* and no CI. */
function cleanEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.startsWith("GIT_") && name !== "CI") env[name] = value;
  }
  return env;
}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, ...args) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/**
 * @param {string} cwd
 * @param {string} name
 * @param {string} content
 */
function write(cwd, name, content) {
  mkdirSync(join(cwd, name, ".."), { recursive: true });
  writeFileSync(join(cwd, name), content);
}

/**
 * A work clone with a bare origin that already has `main`, plus a second clone to move origin ahead.
 * @param {Record<string, string>} files committed on main
 */
function makeRepo(files = {}) {
  const base = mkdtempSync(join(fixtureRoot, "rr hooks "));
  const origin = join(base, "origin.git");
  git(base, "init", "--bare", "--initial-branch=main", origin);
  /** @param {string} name */
  const clone = (name) => {
    const dir = join(base, name);
    git(base, "clone", "--quiet", origin, dir);
    git(dir, "config", "user.email", "test@example.com");
    git(dir, "config", "user.name", "Test");
    git(dir, "config", "commit.gpgsign", "false");
    git(dir, "config", "core.hooksPath", "/dev/null"); // the hooks under test are run by hand
    return dir;
  };
  const work = clone("work");
  git(work, "checkout", "--quiet", "-b", "main");
  write(
    work,
    "package.json",
    JSON.stringify({
      name: "fixture",
      type: "module",
      scripts: { check: "node check.js" },
    }),
  );
  write(work, "check.js", "process.exit(1);\n");
  for (const [name, content] of Object.entries(files))
    write(work, name, content);
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-104: fixture");
  git(work, "push", "--quiet", "origin", "main");
  // prettier and lint-staged resolve from this repo's node_modules.
  symlinkSync(join(REPO, "node_modules"), join(work, "node_modules"));
  return { work, origin, clone };
}

/**
 * @param {string} cwd
 * @param {string} hook
 * @param {{ args?: string[]; input?: string; env?: NodeJS.ProcessEnv }} [options]
 */
function runHook(cwd, hook, options = {}) {
  const result = spawnSync(
    process.execPath,
    [CLI, hook, ...(options.args ?? [])],
    {
      cwd,
      encoding: "utf8",
      input: options.input ?? "",
      env: options.env ?? cleanEnv(),
    },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** @param {string} cwd @param {string} ref */
const pushLine = (cwd, ref) =>
  `refs/heads/${ref} ${git(cwd, "rev-parse", "HEAD")} refs/heads/${ref} ${ZERO}\n`;

test("gitleaks is installed (the secret test must run, never skip)", () => {
  const result = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  assert.equal(
    result.status,
    0,
    "install gitleaks: brew install gitleaks, or see .github/actions/security-scan",
  );
});

test("pre-commit formats staged files with Prettier without running ESLint or guardrails", () => {
  const policy = `"${"Your session has ended. Sign in again to keep working on this workspace. ".repeat(2)}"`;
  const { work } = makeRepo({
    "eslint.config.js":
      'export default [{ files: ["**/*.js"], rules: { "no-undef": "error" } }];\n',
    "src/messages.js": `export const ended = ${policy};\n`,
  });
  // ESLint undefined-variable error and static guardrail findings do not block local pre-commit (Cloud CI enforces them).
  write(work, "src/unformatted.js", "export const   answer={a:1,b:2}\n");
  write(work, "src/errors.js", `export const expired = ${policy};\n`);
  write(work, "src/undef.js", "undefinedThing();\n");
  git(work, "add", "src/unformatted.js", "src/errors.js", "src/undef.js");
  const result = runHook(work, "pre-commit");
  assert.equal(result.status, 0, result.output);
  assert.equal(
    readFileSync(join(work, "src/unformatted.js"), "utf8"),
    "export const answer = { a: 1, b: 2 };\n",
  );
  assert.doesNotMatch(result.output, /buildproveship-guardrails/);
  assert.doesNotMatch(result.output, /no-undef/);
});

test("pre-commit blocks a leaked secret", () => {
  const { work } = makeRepo();
  // Built at run time so this test file is not itself a finding in the repo's gitleaks scan.
  const token = ["ghp", "aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5"].join("_");
  write(work, "settings.js", `export const token = "${token}";\n`);
  git(work, "add", "settings.js");
  const blocked = runHook(work, "pre-commit");
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.output, /leaks found/);
  assert.doesNotMatch(
    blocked.output,
    new RegExp(token),
    "the token must be redacted",
  );
});

test("commit-msg blocks a subject with no Jira key", () => {
  const dir = mkdtempSync(join(fixtureRoot, "rr-msg-"));
  /** @param {string} message */
  const check = (message) => {
    const file = join(dir, "COMMIT_EDITMSG");
    writeFileSync(file, `${message}\n\nbody\n`);
    return runHook(dir, "commit-msg", { args: [file] });
  };
  for (const ok of [
    "RRDPLAT-104: add hooks",
    "RRDSCRUM-450: cut CI",
    "RRDDOCS-7: page",
    'Revert "RRDPLAT-1: x"',
  ]) {
    assert.equal(check(ok).status, 0, ok);
  }
  for (const bad of [
    "add hooks",
    "rrdplat-104: add hooks",
    "RRDPLAT-104 add hooks",
    "RRDPLAT-104:add hooks",
    "RRDPLAT: add hooks",
    "",
  ]) {
    const result = check(bad);
    assert.notEqual(result.status, 0, bad);
    assert.match(result.output, /Jira key/);
  }
});

test("pre-push blocks direct pushes to main", () => {
  const { work } = makeRepo();
  const result = runHook(work, "pre-push", {
    input: `refs/heads/main ${git(work, "rev-parse", "HEAD")} refs/heads/main ${ZERO}\n`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /direct pushes to main are blocked/);
});

/** @param {string} allowedRepo */
function makeFakeGhDir(allowedRepo) {
  const binDir = mkdtempSync(join(fixtureRoot, "gh-bin-"));
  const responder = join(binDir, "gh.cjs");
  writeFileSync(
    responder,
    `const path = process.argv[process.argv.length - 1];
if (path === "repos/${allowedRepo}/rules/branches/main") {
  process.stdout.write(JSON.stringify([{
    type: "required_status_checks",
    ruleset_source_type: "Repository",
    ruleset_source: ${JSON.stringify(allowedRepo)},
    parameters: { required_status_checks: [{ context: "ci / ci", integration_id: 15368 }] },
  }]));
  process.exit(0);
}
process.exit(1);\n`,
  );
  const gh = join(binDir, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\nexec "${process.execPath}" "${responder}" "$@"\n`,
  );
  chmodSync(gh, 0o700);
  return binDir;
}

test("pre-push lets feature branches push freely on hosted-merge-gate repos without running check, fetching, or acquiring locks", () => {
  const { work, clone } = makeRepo({
    "package.json": JSON.stringify({
      name: "hosted-fixture",
      type: "module",
      scripts: { check: "node check.js" },
      "buildproveship-hooks": {
        "hosted-status-check": "ci / ci",
        "push-policy": "hosted-merge-gate",
      },
    }),
  });
  const lockDir = join(fixtureRoot, "never-created.lock");
  const recordFile = join(fixtureRoot, "never-written-passed");

  // Move origin/main ahead without rebasing work.
  const other = clone("other");
  write(other, "other.js", "export const b = 2;\n");
  git(other, "add", ".");
  git(other, "commit", "--quiet", "-m", "RRDPLAT-533: other");
  git(other, "push", "--quiet", "origin", "main");

  // Old commit, behind origin/main, failing check script, dirty working tree, and even a non-checked-out branch.
  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-533-wip", "main");
  write(work, "src/wip.js", "export const a = 1;\n");
  git(work, "add", ".");
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  git(work, "commit", "--quiet", "--date", old, "-m", "RRDPLAT-533: old wip");
  const wipPush = pushLine(work, "feature/RRDPLAT-533-wip");

  git(work, "checkout", "--quiet", "-b", "custom-branch-name", "main");
  write(work, "src/second.js", "export const b = 2;\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-533: second");
  write(work, "package.json", "{}\n"); // dirty working tree & no check script

  const baseEnv = cleanEnv();
  const ghBin = makeFakeGhDir("buildproveship/buildproveship");
  const env = {
    ...baseEnv,
    PATH: `${ghBin}:${baseEnv["PATH"] ?? ""}`,
    BPS_CHECK_LOCK_DIR: lockDir,
    BPS_PREPUSH_PASSED_FILE: recordFile,
  };
  for (const input of [wipPush, pushLine(work, "custom-branch-name")]) {
    const result = runHook(work, "pre-push", {
      args: ["origin", "https://github.com/buildproveship/buildproveship.git"],
      input,
      env,
    });
    assert.equal(result.status, 0, result.output);
    assert.doesNotMatch(result.output, /npm run/);
  }
  assert.equal(existsSync(lockDir), false);
  assert.equal(existsSync(recordFile), false);

  // Pushing to an unverified/other remote URL does not skip local checks.
  const otherRemote = runHook(work, "pre-push", {
    args: ["mirror", "https://github.com/example/unprotected.git"],
    input: pushLine(work, "custom-branch-name"),
    env,
  });
  assert.notEqual(otherRemote.status, 0);

  // Configured package.json pre-push extensions fail loudly with an actionable migration message.
  const extRepo = makeRepo({
    "package.json": JSON.stringify({
      name: "ext-fixture",
      "buildproveship-hooks": { "pre-push": ["npm run check:push"] },
    }),
  });
  git(extRepo.work, "checkout", "--quiet", "-b", "feature/RRDPLAT-533-ext");
  const extPush = runHook(extRepo.work, "pre-push", {
    input: pushLine(extRepo.work, "feature/RRDPLAT-533-ext"),
  });
  assert.notEqual(extPush.status, 0);
  assert.match(extPush.output, /"buildproveship-hooks"\."pre-push"/);
});

test("pre-push runs lock-free local check for consumers without hosted-merge-gate and skips it on branch deletion", () => {
  const { work } = makeRepo({
    ".gitignore": "node_modules\n",
  });
  const lockDir = join(fixtureRoot, "non-hosted-never-created.lock");
  const recordFile = join(fixtureRoot, "non-hosted-passed");
  const env = {
    ...cleanEnv(),
    BPS_CHECK_LOCK_DIR: lockDir,
    BPS_PREPUSH_PASSED_FILE: recordFile,
  };

  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-533-other", "main");
  write(work, "other-branch.js", "export const o = 1;\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-533: other branch");
  const otherPush = pushLine(work, "feature/RRDPLAT-533-other");

  git(
    work,
    "checkout",
    "--quiet",
    "-b",
    "feature/RRDPLAT-533-local-check",
    "main",
  );
  // Pushing a non-checked-out commit is rejected before running check.
  const mismatch = runHook(work, "pre-push", { input: otherPush, env });
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.output, /checked-out HEAD/);

  // Dirty worktree is rejected before running check.
  write(work, "dirty.js", "export const d = 1;\n");
  const dirty = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-533-local-check"),
    env,
  });
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.output, /uncommitted changes/);
  rmSync(join(work, "dirty.js"));

  const failed = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-533-local-check"),
    env,
  });
  assert.notEqual(failed.status, 0);
  assert.equal(existsSync(lockDir), false);
  assert.equal(existsSync(recordFile), false);

  // Branch deletion never runs local check.
  const head = git(work, "rev-parse", "HEAD");
  assert.equal(
    runHook(work, "pre-push", {
      input: `(delete) ${ZERO} refs/heads/feature/RRDPLAT-533-local-check ${head}\n`,
      env,
    }).status,
    0,
  );

  // Clean passing push records HEAD, strips inherited GIT_* env, and never creates a cross-repo lock.
  write(
    work,
    "check.js",
    "if (process.env.GIT_DIR || process.env.GIT_INDEX_FILE) process.exit(2);\nprocess.exit(0);\n",
  );
  git(work, "add", "check.js");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-533: pass check");
  const passSha = git(work, "rev-parse", "HEAD");
  const passed = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-533-local-check"),
    env: {
      ...env,
      GIT_DIR: join(work, ".git"),
      GIT_INDEX_FILE: join(work, ".git", "index"),
    },
  });
  assert.equal(passed.status, 0, passed.output);
  assert.equal(existsSync(lockDir), false);
  assert.match(readFileSync(recordFile, "utf8"), new RegExp(passSha));
});

test("pre-push protects release tag format, ordering, and immutability without moving or deleting tags", () => {
  const { work, origin } = makeRepo();
  const main = git(work, "rev-parse", "HEAD");
  /** @param {string} tag @param {string} localSha @param {string} [remoteSha] */
  const pushTag = (tag, localSha, remoteSha = ZERO) =>
    runHook(work, "pre-push", {
      input: `refs/tags/${tag} ${localSha} refs/tags/${tag} ${remoteSha}\n`,
    });

  assert.equal(pushTag("v1.4.0", main).status, 0);
  assert.equal(pushTag("@buildproveship/ui-web@2.0.0", main).status, 0);
  assert.equal(pushTag("v1.5.0-rc.1", main).status, 0);

  // Pushing a version older than an already-published remote tag is blocked.
  git(origin, "tag", "v1.5.0", main);
  const backwards = pushTag("v1.4.0", main);
  assert.notEqual(backwards.status, 0);
  assert.match(backwards.output, /v1\.5\.0 is already released/);

  const named = pushTag("uat-latest", main);
  assert.notEqual(named.status, 0);
  assert.match(named.output, /not a release tag/);

  const moved = pushTag("v1.4.0", main, main);
  assert.notEqual(moved.status, 0);
  assert.match(moved.output, /release tags never move/);

  const deleted = pushTag("v1.4.0", ZERO, main);
  assert.notEqual(deleted.status, 0);
  assert.match(deleted.output, /cannot be deleted/);

  // A commit that is not on origin/main cannot be tagged as a release.
  git(
    work,
    "checkout",
    "--quiet",
    "-b",
    "feature/RRDPLAT-533-unmerged",
    "main",
  );
  write(work, "src/ok.js", "export const a = 1;\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-533: unmerged");
  const offMain = pushTag("v1.6.0", git(work, "rev-parse", "HEAD"));
  assert.notEqual(offMain.status, 0);
  assert.match(offMain.output, /must point at a commit on origin\/main/);

  // Deleting a branch is always allowed.
  assert.equal(
    runHook(work, "pre-push", {
      input: `(delete) ${ZERO} refs/heads/feature/RRDPLAT-533-done ${main}\n`,
    }).status,
    0,
  );
});

test("tag-only push passes without branch checks or local check, even with dirty worktree or non-main checkout (RRDPLAT-167)", () => {
  const { work, origin } = makeRepo({ ".gitignore": "node_modules\n" });
  const mainSha = git(work, "rev-parse", "HEAD");
  git(work, "tag", "-a", "v1.4.1", "-m", "RRDPLAT-167: release", mainSha);
  const annotatedSha = git(work, "rev-parse", "refs/tags/v1.4.1");

  // Checked out on a feature branch with uncommitted changes and a failing check.js.
  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-167-wip", "main");
  write(work, "dirty.js", "export const dirty = true;\n");

  const result = runHook(work, "pre-push", {
    args: ["origin", origin],
    input:
      [
        `refs/tags/v1.4.0 ${mainSha} refs/tags/v1.4.0 ${ZERO}`,
        `refs/tags/v1.4.1 ${annotatedSha} refs/tags/v1.4.1 ${ZERO}`,
      ].join("\n") + "\n",
  });
  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /checked-out HEAD|uncommitted changes/);

  // Custom remote name uses the target remote rather than hardcoding origin.
  git(work, "remote", "add", "upstream", origin);
  const customRemote = runHook(work, "pre-push", {
    args: ["upstream", origin],
    input: `refs/tags/v1.4.2 ${mainSha} refs/tags/v1.4.2 ${ZERO}\n`,
  });
  assert.equal(customRemote.status, 0, customRemote.output);
});

test("mixed branch and tag push runs branch checks and rejects invalid branch or off-main tag (RRDPLAT-167)", () => {
  const { work } = makeRepo({ ".gitignore": "node_modules\n" });
  const mainSha = git(work, "rev-parse", "HEAD");
  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-167-mixed", "main");
  write(work, "src/feature.js", "export const x = 1;\n");
  git(work, "add", "src/feature.js");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-167: feature commit");
  const branchSha = git(work, "rev-parse", "HEAD");

  // Failing local check.js blocks a mixed branch + valid-tag push on a non-hosted repo.
  const failingCheck = runHook(work, "pre-push", {
    input:
      [
        `refs/heads/feature/RRDPLAT-167-mixed ${branchSha} refs/heads/feature/RRDPLAT-167-mixed ${ZERO}`,
        `refs/tags/v1.4.0 ${mainSha} refs/tags/v1.4.0 ${ZERO}`,
      ].join("\n") + "\n",
  });
  assert.notEqual(failingCheck.status, 0);

  // Fixing check.js allows a mixed branch + valid-tag push, while an off-main tag is still blocked.
  write(work, "check.js", "process.exit(0);\n");
  git(work, "add", "check.js");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-167: pass check");
  const passSha = git(work, "rev-parse", "HEAD");

  const offMainTag = runHook(work, "pre-push", {
    input:
      [
        `refs/heads/feature/RRDPLAT-167-mixed ${passSha} refs/heads/feature/RRDPLAT-167-mixed ${ZERO}`,
        `refs/tags/v1.4.0 ${passSha} refs/tags/v1.4.0 ${ZERO}`,
      ].join("\n") + "\n",
  });
  assert.notEqual(offMainTag.status, 0);
  assert.match(offMainTag.output, /must point at a commit on origin\/main/);

  const recordFile = join(fixtureRoot, "mixed-push-passed");
  const validMixed = runHook(work, "pre-push", {
    input:
      [
        `refs/heads/feature/RRDPLAT-167-mixed ${passSha} refs/heads/feature/RRDPLAT-167-mixed ${ZERO}`,
        `refs/tags/v1.4.0 ${mainSha} refs/tags/v1.4.0 ${ZERO}`,
      ].join("\n") + "\n",
    env: { ...cleanEnv(), BPS_PREPUSH_PASSED_FILE: recordFile },
  });
  assert.equal(validMixed.status, 0, validMixed.output);
  assert.match(readFileSync(recordFile, "utf8"), new RegExp(passSha));
});

test("install fails without writing hooks when Git configuration is locked", () => {
  const { work } = makeRepo();
  write(work, ".git/config.lock", "synthetic concurrent config writer\n");
  const result = runHook(work, "install");
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /husky:/);
  assert.equal(existsSync(join(work, ".husky")), false);
});

test("the install CLI reports missing Git without a startup TypeError", () => {
  const { work } = makeRepo();
  const result = runHook(work, "install", { env: { ...cleanEnv(), PATH: "" } });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /git.*ENOENT/);
  assert.equal(existsSync(join(work, ".husky")), false);
  assert.doesNotMatch(result.output, /TypeError/);
});

test("install points git at Husky and writes the three hooks; CI skips it", () => {
  const { work } = makeRepo();
  assert.equal(
    runHook(work, "install", { env: { ...cleanEnv(), CI: "true" } }).status,
    0,
  );
  assert.equal(
    spawnSync("git", ["config", "core.hooksPath"], {
      cwd: work,
      encoding: "utf8",
    }).stdout.trim(),
    "/dev/null",
  );

  assert.equal(
    runHook(work, "install", { env: { ...cleanEnv(), HUSKY: "0" } }).status,
    0,
  );
  assert.equal(
    existsSync(join(work, ".husky")),
    false,
    "HUSKY=0 writes nothing",
  );

  assert.equal(runHook(work, "install").status, 0);
  assert.equal(git(work, "config", "core.hooksPath"), ".husky/_");
  for (const hook of ["pre-commit", "commit-msg", "pre-push"]) {
    const text = readFileSync(join(work, ".husky", hook), "utf8");
    assert.ok(text.endsWith(`hooks/cli.js' ${hook} "$@"\n`), text);
  }
  // The installed hook really runs: a bad subject is rejected through git itself.
  write(work, "x.js", "export const x = 1;\n");
  git(work, "add", "x.js");
  const commit = spawnSync("git", ["commit", "-m", "no key"], {
    cwd: work,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.notEqual(commit.status, 0);
  assert.match(`${commit.stdout}${commit.stderr}`, /Jira key/);
});

/**
 * @param {string} file
 * @returns {{ on: Record<string, unknown>; jobs: Record<string, { if?: string; "runs-on"?: string; with?: Record<string, string>; uses?: string; needs?: string; steps?: { run?: string; id?: string }[] }>; concurrency?: { "cancel-in-progress": string } }}
 */
function workflow(file) {
  return parse(readFileSync(join(REPO, file), "utf8"));
}

test("the manual E2E workflow runs only by hand, never for pull requests, pushes or a schedule", () => {
  const nightly = workflow(".github/workflows/reusable-nightly.yml");
  assert.match(nightly.jobs["e2e"]?.if ?? "", /workflow_dispatch/);
  assert.doesNotMatch(nightly.jobs["e2e"]?.if ?? "", /schedule|push/);
  assert.doesNotMatch(nightly.jobs["e2e"]?.if ?? "", /pull_request/);
  assert.equal(nightly.jobs["e2e"]?.["runs-on"], "${{ inputs.runner }}");
});

test("workflows install from GitHub Packages with a token, and the ones that run the hook tests install gitleaks", () => {
  for (const file of [
    ".github/workflows/reusable-nightly.yml",
    "templates/copilot-setup-steps.yml",
  ]) {
    const text = readFileSync(join(REPO, file), "utf8");
    assert.match(text, /registry-url: https:\/\/npm\.pkg\.github\.com/, file);
    assert.match(text, /NODE_AUTH_TOKEN: \$\{\{ github\.token \}\}/, file);
    assert.match(text, /packages: read/, file);
  }
  // Config's own check includes test/hooks.test.js, which needs gitleaks.
  for (const file of ["pr.yml", "release.yml", "copilot-setup-steps.yml"]) {
    const text = readFileSync(join(REPO, ".github/workflows", file), "utf8");
    assert.match(text, /uses: \.\/\.github\/actions\/install-gitleaks/, file);
  }
});

test("the package ships the hooks bin and its files", () => {
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  assert.equal(pkg.bin["buildproveship-hooks"], "./hooks/cli.js");
  assert.ok(pkg.files.includes("hooks/*.js"));
  assert.ok(pkg.files.includes("templates"));
});

test("merge-proof CLI verifies local pre-push records and fails closed when absent", () => {
  const { work } = makeRepo();
  const sha = git(work, "rev-parse", "HEAD");
  const recordFile = join(fixtureRoot, "cli-merge-proof-passed");
  const env = { ...cleanEnv(), BPS_PREPUSH_PASSED_FILE: recordFile };

  const missing = runHook(work, "merge-proof", { args: ["HEAD"], env });
  assert.equal(missing.status, 1);
  assert.match(missing.output, /merge-proof: blocked/);

  writeFileSync(recordFile, `${sha}\n`);
  const present = runHook(work, "merge-proof", { args: ["HEAD"], env });
  assert.equal(present.status, 0, present.output);
  assert.match(present.output, /merge-proof: ok/);

  // `buildproveship-hooks verify` records HEAD when clean and check passes, enabling merge-proof for local-only repos.
  const verifyRepo = makeRepo({
    ".gitignore": "node_modules\n",
    "package.json": JSON.stringify({
      name: "verify-fixture",
      type: "module",
      scripts: { check: "node -e 'process.exit(0)'" },
    }),
  });
  const verifyRecord = join(fixtureRoot, "verify-merge-proof-passed");
  const verifyEnv = { ...cleanEnv(), BPS_PREPUSH_PASSED_FILE: verifyRecord };
  write(verifyRepo.work, "untracked.js", "export const u = 1;\n");
  assert.equal(
    runHook(verifyRepo.work, "verify", { env: verifyEnv }).status,
    0,
  );
  assert.equal(
    runHook(verifyRepo.work, "merge-proof", {
      args: ["HEAD"],
      env: verifyEnv,
    }).status,
    1,
    "untracked files must prevent verify from writing a merge-proof receipt",
  );
  rmSync(join(verifyRepo.work, "untracked.js"));
  assert.equal(
    runHook(verifyRepo.work, "verify", { env: verifyEnv }).status,
    0,
  );
  const verified = runHook(verifyRepo.work, "merge-proof", {
    args: ["HEAD"],
    env: verifyEnv,
  });
  assert.equal(verified.status, 0, verified.output);
  assert.match(verified.output, /merge-proof: ok/);
});
