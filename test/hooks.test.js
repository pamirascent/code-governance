// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: shared hooks and workflows using temporary repositories and controlled subprocess failures.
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

/** Environment for spawned git and hooks: no GIT_* (tests run inside the pre-push hook) and no CI. */
function cleanEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.startsWith("GIT_") && name !== "CI") env[name] = value;
  }
  // Fixture pushes take their own check lock, never the machine's (RRDPLAT-211).
  env["BPS_CHECK_LOCK_DIR"] = join(fixtureRoot, "check.lock");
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
  // Stands in for the repo's real `npm run check`: fails on a leaked GIT_DIR, FAIL_CHECK, or src/broken.js.
  write(
    work,
    "check.js",
    'import { existsSync } from "node:fs";\nprocess.exit(process.env["GIT_DIR"] || process.env["FAIL_CHECK"] || existsSync("src/broken.js") ? 1 : 0);\n',
  );
  write(
    work,
    "eslint.config.js",
    'export default [{ files: ["**/*.js"], rules: { "no-undef": "error" } }];\n',
  );
  for (const [name, content] of Object.entries(files))
    write(work, name, content);
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-104: fixture");
  git(work, "push", "--quiet", "origin", "main");
  // eslint, prettier and lint-staged resolve from this repo's node_modules.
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

test("pre-commit blocks a lint error and lets clean code through", () => {
  const { work } = makeRepo();
  write(work, "bad.js", "undefinedThing();\n");
  git(work, "add", "bad.js");
  const blocked = runHook(work, "pre-commit");
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.output, /no-undef/);

  git(work, "reset", "--quiet", "bad.js");
  write(work, "good.js", "export const answer = 42;\n");
  git(work, "add", "good.js");
  assert.equal(runHook(work, "pre-commit").status, 0);
});

test("pre-commit blocks a guardrail finding in the staged files only (RRDPLAT-180)", () => {
  // Built at run time so this test file holds no long literal twice itself.
  const policy = `"${"Your session has ended. Sign in again to keep working on this workspace. ".repeat(2)}"`;
  const { work } = makeRepo({
    "scripts/old.sh": "git diff --name-only origin/main HEAD\n",
    "src/messages.js": `export const ended = ${policy};\n`,
  });
  // A finding already on main, in a file this commit does not touch, does not block it.
  write(work, "src/ok.js", "export const answer = 42;\n");
  git(work, "add", "src/ok.js");
  assert.equal(runHook(work, "pre-commit").status, 0);

  // A second copy of a long literal in a staged file does.
  write(work, "src/errors.js", `export const expired = ${policy};\n`);
  git(work, "add", "src/errors.js");
  const blocked = runHook(work, "pre-commit");
  assert.notEqual(blocked.status, 0);
  // The first copy (in path order) is reported, naming the staged file.
  assert.match(blocked.output, /duplicated-long-literal .*src\/errors\.js/);
  assert.doesNotMatch(blocked.output, /diff-without-merge-base/);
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

test("pre-push blocks a branch that is behind the latest origin/main, then passes once rebased", () => {
  const { work, clone } = makeRepo();
  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-1-feature");
  write(work, "feature.js", "export const a = 1;\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-104: feature");

  const other = clone("other"); // somebody else lands a commit on main; `work` has not fetched it
  write(other, "other.js", "export const b = 2;\n");
  git(other, "add", ".");
  git(other, "commit", "--quiet", "-m", "RRDPLAT-1: other");
  git(other, "push", "--quiet", "origin", "main");

  const stale = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-1-feature"),
  });
  assert.notEqual(stale.status, 0);
  assert.match(stale.output, /not rebased on the latest origin\/main/);

  git(work, "rebase", "--quiet", "origin/main");
  assert.equal(
    runHook(work, "pre-push", {
      input: pushLine(work, "feature/RRDPLAT-1-feature"),
    }).status,
    0,
  );
});

test("pre-push blocks a direct push to main", () => {
  const { work } = makeRepo();
  const result = runHook(work, "pre-push", {
    input: `refs/heads/main ${git(work, "rev-parse", "HEAD")} refs/heads/main ${ZERO}\n`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /direct pushes to main are blocked/);
});

/** A repo whose `check` script stands in for a real check (see makeRepo).
 * @param {Record<string, string>} extraFiles
 */
function makeScriptedRepo(extraFiles = {}) {
  return makeRepo(extraFiles);
}

/**
 * Commit one change on a new branch off main and return its push line.
 * @param {string} work
 * @param {string} branch
 * @param {() => void} change
 */
function branchWithChange(work, branch, change) {
  git(work, "checkout", "--quiet", "-b", branch, "main");
  change();
  git(work, "add", ".");
  git(work, "commit", "--quiet", "-m", "RRDPLAT-104: change");
  return pushLine(work, branch);
}

test("pre-push runs the repo's npm run check as the gate, and nothing else", () => {
  const { work } = makeScriptedRepo();
  /** @param {string} branch @param {string} file */
  const branchWith = (branch, file) =>
    branchWithChange(work, branch, () =>
      write(work, file, "export const a = 1;\n"),
    );

  const failing = runHook(work, "pre-push", {
    input: branchWith("feature/RRDPLAT-1-broken", "src/broken.js"),
  });
  assert.notEqual(failing.status, 0);
  assert.match(failing.output, /npm run --silent check/);

  // Git gives hooks GIT_DIR; the repo's check must not see it (it would point temporary repos at this one).
  const fine = runHook(work, "pre-push", {
    input: branchWith("feature/RRDPLAT-1-fine", "src/ok.js"),
    env: { ...cleanEnv(), GIT_DIR: join(work, ".git") },
  });
  assert.equal(fine.status, 0, fine.output);

  const failed = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-1-fine"),
    env: { ...cleanEnv(), FAIL_CHECK: "1" },
  });
  assert.notEqual(failed.status, 0);

  // A docs-only change is checked too: the gate has no exemptions.
  const docs = branchWith("feature/RRDPLAT-1-docs", "README.md");
  assert.notEqual(
    runHook(work, "pre-push", {
      input: docs,
      env: { ...cleanEnv(), FAIL_CHECK: "1" },
    }).status,
    0,
  );
});

test("hosted-merge-gate verifies GitHub ruleset enforcement for any consumer repo and keeps protected quick script", () => {
  const pkg = {
    scripts: { check: "exit 1", "check:push": "echo quick check ran" },
    "buildproveship-hooks": {
      "hosted-status-check": "ci / ci",
      "push-policy": "hosted-merge-gate",
    },
  };
  const { work } = makeRepo({ "package.json": JSON.stringify(pkg) });
  const bin = join(work, ".git", "fixture-bin-policy");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    [
      "#!/bin/sh",
      'if [ "$*" = "api --hostname github.com repos/buildproveship/frontend-ui/rules/branches/main" ]; then',
      '  printf \'[{"type":"required_status_checks","ruleset_source_type":"Repository","ruleset_source":"buildproveship/frontend-ui","parameters":{"required_status_checks":[{"context":"ci / ci","integration_id":15368}]}}]\'',
      "  exit 0",
      "fi",
      'printf "[]"',
    ].join("\n"),
    { mode: 0o700 },
  );
  const env = {
    ...cleanEnv(),
    PATH: `${bin}:${process.env["PATH"] ?? ""}`,
  };
  const input = branchWithChange(work, "feature/RRDPLAT-114-script", () =>
    write(work, "scripts/example.js", "export const example = true;"),
  );
  const app = runHook(work, "pre-push", {
    args: ["origin", "git@github.com:buildproveship/frontend-ui.git"],
    input,
    env,
  });
  assert.equal(app.status, 0, app.output);
  assert.match(app.output, /quick check ran/);
  const edited = branchWithChange(work, "feature/RRDPLAT-114-edit-quick", () =>
    write(
      work,
      "package.json",
      JSON.stringify({
        ...pkg,
        scripts: { check: "exit 1", "check:push": "exit 2" },
      }),
    ),
  );
  const editedResult = runHook(work, "pre-push", {
    args: ["origin", "git@github.com:buildproveship/frontend-ui.git"],
    input: edited,
    env,
  });
  assert.equal(editedResult.status, 0, editedResult.output);
  assert.match(editedResult.output, /quick check ran/);
  git(work, "checkout", "--quiet", "feature/RRDPLAT-114-script");
  const other = runHook(work, "pre-push", {
    args: ["origin", "git@github.com:example/other.git"],
    input,
    env,
  });
  assert.notEqual(other.status, 0, other.output);
  assert.doesNotMatch(other.output, /quick check ran/);
});

test("hosted pre-push uses the quick check only with a trusted opt-in and the exact required GitHub Actions check", () => {
  const receipt = join(fixtureRoot, "hosted-prepush-passed");
  const quickScript = "echo quick check ran";
  const packageJson = {
    name: "hosted-fixture",
    type: "module",
    scripts: { check: "node check.js", "check:push": quickScript },
    "buildproveship-hooks": { "hosted-status-check": "ci / ci" },
  };
  const { work } = makeRepo({ "package.json": JSON.stringify(packageJson) });
  const bin = join(work, ".git", "fixture-bin");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    '#!/bin/sh\n[ "$*" = "api --hostname github.com repos/example/repo/rules/branches/main" ] || exit 1\nprintf "%s" "$FIXTURE_GH_RULES"\n',
    { mode: 0o700 },
  );
  const remote = ["origin", "git@github.com:example/repo.git"];
  const rule = {
    type: "required_status_checks",
    ruleset_source_type: "Repository",
    ruleset_source: "example/repo",
    parameters: {
      required_status_checks: [{ context: "ci / ci", integration_id: 15368 }],
    },
  };
  const input = branchWithChange(work, "feature/RRDPLAT-114-hosted", () =>
    write(work, "README.md", "ordinary branch"),
  );
  const env = {
    ...cleanEnv(),
    PATH: `${bin}:${process.env["PATH"] ?? ""}`,
    BPS_PREPUSH_PASSED_FILE: receipt,
    FAIL_CHECK: "1",
  };
  const match = runHook(work, "pre-push", {
    args: remote,
    input,
    env: { ...env, FIXTURE_GH_RULES: JSON.stringify([rule]) },
  });
  assert.equal(match.status, 0, match.output);
  assert.match(match.output, /quick check ran/);
  assert.ok(!existsSync(receipt), "quick checks must not record a full pass");

  for (const unverified of [
    [],
    [{ ...rule, ruleset_source_type: "Organization" }],
    [{ ...rule, ruleset_source: "example/other" }],
    [
      {
        ...rule,
        parameters: {
          required_status_checks: [{ context: "ci / ci", integration_id: 1 }],
        },
      },
    ],
  ]) {
    const result = runHook(work, "pre-push", {
      args: remote,
      input,
      env: { ...env, FIXTURE_GH_RULES: JSON.stringify(unverified) },
    });
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, /npm run --silent check\n/);
    assert.doesNotMatch(result.output, /quick check ran/);
  }
  const mismatched = runHook(work, "pre-push", {
    args: ["origin", "https://github.com/example/other.git"],
    input,
    env: { ...env, FIXTURE_GH_RULES: JSON.stringify([rule]) },
  });
  assert.notEqual(mismatched.status, 0, mismatched.output);

  const changed = branchWithChange(
    work,
    "feature/RRDPLAT-114-edited-script",
    () =>
      write(
        work,
        "package.json",
        JSON.stringify({
          ...packageJson,
          scripts: { ...packageJson.scripts, "check:push": "node --version" },
        }),
      ),
  );
  const modified = runHook(work, "pre-push", {
    args: remote,
    input: changed,
    env: { ...env, FIXTURE_GH_RULES: JSON.stringify([rule]) },
  });
  assert.notEqual(modified.status, 0, modified.output);
  assert.match(modified.output, /npm run --silent check\n/);

  const editedWorkflow = branchWithChange(
    work,
    "feature/RRDPLAT-114-gate-edit",
    () => write(work, ".github/workflows/pr.yml", "name: changed workflow"),
  );
  const gateChange = runHook(work, "pre-push", {
    args: remote,
    input: editedWorkflow,
    env: { ...env, FIXTURE_GH_RULES: JSON.stringify([rule]) },
  });
  assert.notEqual(gateChange.status, 0, gateChange.output);
  assert.match(gateChange.output, /npm run --silent check\n/);
});

test("pre-push fails clearly in a repo with no check script", () => {
  const { work } = makeRepo({
    "package.json": JSON.stringify({ name: "fixture", type: "module" }),
  });
  const input = branchWithChange(work, "feature/RRDPLAT-1-nocheck", () =>
    write(work, "src/a.js", "export const a = 1;\n"),
  );
  const result = runHook(work, "pre-push", { input });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /no "check" script/);
});

test("pre-push runs a repo's extension commands first, and one that fails stops the push", () => {
  const { work } = makeRepo({
    "package.json": JSON.stringify({
      name: "fixture",
      type: "module",
      scripts: { check: "node check.js" },
      "buildproveship-hooks": {
        "pre-push": ["echo first-extension", "exit 7"],
      },
    }),
  });
  const input = branchWithChange(work, "feature/RRDPLAT-1-extend", () =>
    write(work, "src/a.js", "export const a = 1;\n"),
  );
  const result = runHook(work, "pre-push", { input });
  assert.equal(result.status, 7, result.output);
  assert.match(result.output, /first-extension/);
});

test("pre-push only vouches for the checked-out commit", () => {
  const { work } = makeScriptedRepo();
  const first = branchWithChange(work, "feature/RRDPLAT-1-first", () =>
    write(work, "src/a.js", "export const a = 1;\n"),
  );
  branchWithChange(work, "feature/RRDPLAT-1-second", () =>
    write(work, "src/b.js", "export const b = 1;\n"),
  );
  // `first` is pushed while `second` is checked out: the scripts would test the wrong code.
  const other = runHook(work, "pre-push", { input: first });
  assert.notEqual(other.status, 0);
  assert.match(other.output, /one branch at a time/);

  write(
    work,
    "package.json",
    `${readFileSync(join(work, "package.json"), "utf8")}\n`,
  );
  const dirty = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-1-second"),
  });
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.output, /uncommitted changes/);
});

test("pre-push fails when Git cannot inspect the working tree status", () => {
  const { work } = makeScriptedRepo();
  const input = branchWithChange(work, "feature/RRDPLAT-1-inspection", () =>
    write(work, "src/a.js", "export const a = 1;\n"),
  );
  const bin = join(work, "fake-bin");
  mkdirSync(bin);
  const realGit = spawnSync("which", ["git"], {
    encoding: "utf8",
  }).stdout.trim();
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh
if [ "$1" = "$FAIL_GIT_COMMAND" ]; then
  echo "synthetic inspection failure" >&2
  exit 2
fi
exec "$REAL_GIT" "$@"
`,
  );
  chmodSync(join(bin, "git"), 0o755);
  for (const command of ["status"]) {
    const result = runHook(work, "pre-push", {
      input,
      env: {
        ...cleanEnv(),
        PATH: `${bin}:${process.env["PATH"]}`,
        REAL_GIT: realGit,
        FAIL_GIT_COMMAND: command,
      },
    });
    assert.notEqual(result.status, 0, `${command}: ${result.output}`);
    assert.match(result.output, /synthetic inspection failure/);
    assert.doesNotMatch(result.output, /npm run/);
  }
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
  for (const file of ["release.yml", "copilot-setup-steps.yml"]) {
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

test("pre-push blocks a branch not named after its Jira ticket, new or already pushed, and lets bot branches through", () => {
  const { work } = makeRepo();
  const head = git(work, "rev-parse", "HEAD");
  /** @param {string} branch @param {string} remoteSha */
  const push = (branch, remoteSha) =>
    runHook(work, "pre-push", {
      input: `refs/heads/${branch} ${head} refs/heads/${branch} ${remoteSha}\n`,
    });

  const unnamed = push("claude/fix-things", ZERO);
  assert.notEqual(unnamed.status, 0);
  assert.match(unnamed.output, /not named after its Jira ticket/);

  // Trunk-based development (RRDPLAT-190): a branch pushed before the naming rule no longer gets through either.
  assert.notEqual(push("claude/fix-things", head).status, 0);
  assert.equal(push("renovate/node-24.x", ZERO).status, 0);
  assert.equal(push("feature/RRDSCRUM-99-demo", ZERO).status, 0);
  // Deleting an old branch is always allowed: that is the clean-up.
  assert.equal(
    runHook(work, "pre-push", {
      input: `(delete) ${ZERO} refs/heads/claude/fix-things ${head}\n`,
    }).status,
    0,
  );
});

test("pre-push blocks environment and release branches next to main (RRDPLAT-190)", () => {
  const { work } = makeRepo();
  const head = git(work, "rev-parse", "HEAD");
  for (const branch of [
    "develop",
    "dev",
    "uat",
    "staging",
    "production",
    "release/1.4",
  ]) {
    for (const remoteSha of [ZERO, head]) {
      const result = runHook(work, "pre-push", {
        input: `refs/heads/${branch} ${head} refs/heads/${branch} ${remoteSha}\n`,
      });
      assert.notEqual(result.status, 0, branch);
      assert.match(
        result.output,
        /long-lived branch, and main is the only one/,
        branch,
      );
    }
  }
});

test("pre-push allows a release tag on main only, and never moves or deletes one (RRDPLAT-190)", () => {
  const { work } = makeScriptedRepo();
  const main = git(work, "rev-parse", "HEAD");
  /** @param {string} tag @param {string} localSha @param {string} [remoteSha] */
  const pushTag = (tag, localSha, remoteSha = ZERO) =>
    runHook(work, "pre-push", {
      input: `refs/tags/${tag} ${localSha} refs/tags/${tag} ${remoteSha}\n`,
    });

  assert.equal(pushTag("v1.4.0", main).status, 0);
  assert.equal(pushTag("@buildproveship/ui-web@2.0.0", main).status, 0);
  assert.equal(pushTag("v1.5.0-rc.1", main).status, 0);

  const named = pushTag("uat-latest", main);
  assert.notEqual(named.status, 0);
  assert.match(named.output, /not a release tag/);

  const moved = pushTag("v1.4.0", main, main);
  assert.notEqual(moved.status, 0);
  assert.match(moved.output, /release tags never move/);

  const deleted = pushTag("v1.4.0", ZERO, main);
  assert.notEqual(deleted.status, 0);
  assert.match(deleted.output, /cannot be deleted/);

  // A release never goes backwards (the 2 Dec 2026 v14.5.0-after-v14.5.1 tag).
  git(work, "tag", "v2.0.0");
  git(work, "push", "--quiet", "origin", "refs/tags/v2.0.0");
  const backwards = pushTag("v1.9.0", main);
  assert.notEqual(backwards.status, 0);
  assert.match(backwards.output, /v2\.0\.0 is already released/);

  // A commit that is not on origin/main cannot be released.
  branchWithChange(work, "feature/RRDPLAT-1-unmerged", () =>
    write(work, "src/ok.js", "export const a = 1;\n"),
  );
  const offMain = pushTag("v1.6.0", git(work, "rev-parse", "HEAD"));
  assert.notEqual(offMain.status, 0);
  assert.match(offMain.output, /must point at a commit on origin\/main/);
});

test("pre-push refuses a branch that carries a commit older than a week (RRDPLAT-190)", () => {
  const { work } = makeScriptedRepo();
  git(work, "checkout", "--quiet", "-b", "feature/RRDPLAT-1-old", "main");
  write(work, "src/ok.js", "export const a = 1;\n");
  git(work, "add", ".");
  const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
  git(work, "commit", "--quiet", "--date", old, "-m", "RRDPLAT-1: old work");
  const result = runHook(work, "pre-push", {
    input: pushLine(work, "feature/RRDPLAT-1-old"),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /branches live at most 7 days/);
});

test("pre-push records the commit that passed npm run check, and only that one, for the merge guard", () => {
  const { work } = makeScriptedRepo();
  const record = join(fixtureRoot, "prepush-passed");
  const env = { ...cleanEnv(), BPS_PREPUSH_PASSED_FILE: record };
  const broken = runHook(work, "pre-push", {
    input: branchWithChange(work, "feature/RRDPLAT-187-broken", () =>
      write(work, "src/broken.js", "export const a = 1;\n"),
    ),
    env,
  });
  assert.notEqual(broken.status, 0);
  assert.throws(() => readFileSync(record, "utf8"), /ENOENT/);

  const fine = runHook(work, "pre-push", {
    input: branchWithChange(work, "feature/RRDPLAT-187-fine", () =>
      write(work, "src/ok.js", "export const a = 1;\n"),
    ),
    env,
  });
  assert.equal(fine.status, 0, fine.output);
  const head = git(work, "rev-parse", "HEAD").trim();
  assert.deepEqual(readFileSync(record, "utf8").trim().split("\n"), [head]);
});

test("pre-push runs pnpm run --silent check when pnpm-lock.yaml is committed", () => {
  const { work } = makeScriptedRepo({
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  });
  const binDir = mkdtempSync(join(fixtureRoot, "pnpm-bin-"));
  const logFile = join(binDir, "calls.log");
  write(
    binDir,
    "pnpm",
    `#!/bin/sh
echo "$@" >> ${JSON.stringify(logFile)}
exit 0
`,
  );
  chmodSync(join(binDir, "pnpm"), 0o755);
  const baseEnv = cleanEnv();
  const env = {
    ...baseEnv,
    PATH: `${binDir}:${baseEnv["PATH"] ?? ""}`,
    BPS_PREPUSH_PASSED_FILE: join(fixtureRoot, "pnpm-prepush-passed"),
  };
  const result = runHook(work, "pre-push", {
    input: branchWithChange(work, "feature/RRDPLAT-509-pnpm", () =>
      write(work, "src/ok.js", "export const a = 1;\n"),
    ),
    env,
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(readFileSync(logFile, "utf8").trim().split("\n"), [
    "run --silent check",
  ]);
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
});
