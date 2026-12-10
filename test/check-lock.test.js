// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the machine-wide check lock with real processes and a temporary lock folder; not the npm check it guards.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants, getPriority, hostname, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import {
  HELD_ENV,
  withCheckLock,
  withCheckLockAsync,
} from "../hooks/check-lock.js";

const root = mkdtempSync(join(tmpdir(), "check-lock-"));
after(() => rmSync(root, { recursive: true, force: true }));
const LOCK_MODULE = fileURLToPath(
  new URL("../hooks/check-lock.js", import.meta.url),
);
const HOOKS_CLI = fileURLToPath(new URL("../hooks/cli.js", import.meta.url));
const GUARDRAILS_CLI = fileURLToPath(
  new URL("../guardrails/cli.js", import.meta.url),
);

/** @param {string} name */
function lockDir(name) {
  const dir = join(root, name);
  process.env["BPS_CHECK_LOCK_DIR"] = dir;
  return dir;
}

/**
 * Create a lock held by the current live process so child invocations see an active holder.
 * @param {string} name
 */
function createHeldLock(name) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      label: "live-holder",
    }),
  );
  return dir;
}

test("two checks never run at the same time: the second waits for the first", async () => {
  const dir = lockDir("serial");
  const log = join(root, "serial.log");
  // Each child holds the lock for 1.5 s and writes start/end marks; overlapping checks would interleave them.
  const script = `import { appendFileSync } from "node:fs";
import { withCheckLock } from ${JSON.stringify(LOCK_MODULE)};
withCheckLock(process.env.LOCK_LABEL ?? "child", () => {
  appendFileSync(${JSON.stringify(log)}, "start\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  appendFileSync(${JSON.stringify(log)}, "end\\n");
  return 0;
});`;
  const runChild = (/** @type {string} */ label) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
          env: {
            ...process.env,
            BPS_CHECK_LOCK_DIR: dir,
            LOCK_LABEL: label,
            [HELD_ENV]: "",
          },
          stdio: "ignore",
        },
      );
      child.on("exit", resolve);
    });
  const codes = await Promise.all([runChild("a"), runChild("b")]);
  assert.deepEqual(codes, [0, 0]);
  assert.equal(readFileSync(log, "utf8"), "start\nend\nstart\nend\n");
  assert.equal(existsSync(dir), false, "the lock is released after the check");
});

test("a lock left by a process that is gone is taken over", () => {
  const dir = lockDir("stale");
  mkdirSync(dir);
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: 2 ** 22 + 12345,
      host: hostname(),
      label: "crashed",
    }),
  );
  assert.equal(
    withCheckLock("next", () => 0, { env: {}, maxWaitMs: 1000 }),
    0,
  );
});

test("a live holder makes the next check give up after the wait limit, with a message", () => {
  const dir = lockDir("busy");
  mkdirSync(dir);
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({ pid: process.pid, host: hostname(), label: "other" }),
  );
  let ran = false;
  const status = withCheckLock("waiter", () => ((ran = true), 0), {
    env: {},
    maxWaitMs: 1,
  });
  assert.equal(status, 1);
  assert.equal(ran, false);
  rmSync(dir, { recursive: true, force: true });
});

test("a nested check inside a locked one does not wait on its own parent", () => {
  lockDir("nested");
  const status = withCheckLock(
    "outer",
    (env) => {
      assert.equal(env[HELD_ENV], "1");
      return withCheckLock("inner", () => 7, { env, maxWaitMs: 1 });
    },
    { env: {} },
  );
  assert.equal(status, 7);
});

test("withCheckLockAsync holds the lock across await and releases on resolve and reject", async () => {
  const dir = lockDir("async-lock");
  const status = await withCheckLockAsync(
    "async-ok",
    async (env) => {
      assert.equal(env[HELD_ENV], "1");
      assert.equal(existsSync(dir), true);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 42;
    },
    { env: {} },
  );
  assert.equal(status, 42);
  assert.equal(existsSync(dir), false);

  await assert.rejects(
    withCheckLockAsync(
      "async-fail",
      async () => {
        await Promise.resolve();
        throw new Error("boom");
      },
      { env: {} },
    ),
    /boom/,
  );
  assert.equal(existsSync(dir), false);
});

test("buildproveship-hooks run serializes standalone jobs, forwards args/exit code and requires a command", async () => {
  const dir = join(root, "cli-run-serial");
  const log = join(root, "cli-run-serial.log");
  const childCode = `const { parseArgs } = require("node:util");
const fs = require("node:fs");
const [target] = parseArgs({ allowPositionals: true }).positionals;
fs.appendFileSync(target, "start\\n");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
fs.appendFileSync(target, "end\\n");`;

  const runCli = () =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        [HOOKS_CLI, "run", "--", process.execPath, "-e", childCode, log],
        {
          env: {
            ...process.env,
            BPS_CHECK_LOCK_DIR: dir,
            [HELD_ENV]: "",
          },
          stdio: "ignore",
        },
      );
      child.on("exit", resolve);
    });

  const codes = await Promise.all([runCli(), runCli()]);
  assert.deepEqual(codes, [0, 0]);
  assert.equal(readFileSync(log, "utf8"), "start\nend\nstart\nend\n");
  assert.equal(existsSync(dir), false);

  const exit7 = spawnSync(
    process.execPath,
    [HOOKS_CLI, "run", process.execPath, "-e", "process.exit(7)"],
    {
      env: { ...process.env, BPS_CHECK_LOCK_DIR: dir, [HELD_ENV]: "" },
      encoding: "utf8",
    },
  );
  assert.equal(exit7.status, 7);

  const missing = spawnSync(process.execPath, [HOOKS_CLI, "run"], {
    encoding: "utf8",
  });
  assert.equal(missing.status, 2);
});

test("standalone heavy runners (run, verify, lint, verify-clean, full guardrails) contend on the same lock while --static stays unlocked", () => {
  const dir = createHeldLock("contend");
  const repo = join(root, "contend-repo");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8" });
  execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", repo, "config", "user.email", "t@example.test"]);
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({
      name: "contend-fixture",
      version: "1.0.0",
      scripts: { check: "node -e 'process.exit(0)'" },
    }),
  );
  writeFileSync(
    join(repo, "package-lock.json"),
    JSON.stringify({
      name: "contend-fixture",
      version: "1.0.0",
      lockfileVersion: 3,
    }),
  );
  writeFileSync(join(repo, "a.js"), "export const a = 1;\n");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "commit", "-qm", "RRDPLAT-481: init"]);

  const env = {
    ...process.env,
    BPS_CHECK_LOCK_DIR: dir,
    BPS_CHECK_LOCK_MAX_WAIT_MS: "1",
    [HELD_ENV]: "",
  };

  const cases = [
    {
      cli: HOOKS_CLI,
      args: ["run", "--", process.execPath, "-e", "process.exit(0)"],
    },
    { cli: HOOKS_CLI, args: ["verify"] },
    { cli: HOOKS_CLI, args: ["lint"] },
    { cli: HOOKS_CLI, args: ["verify-clean"] },
    { cli: GUARDRAILS_CLI, args: ["--root", repo] },
  ];
  for (const entry of cases) {
    const res = spawnSync(process.execPath, [entry.cli, ...entry.args], {
      cwd: repo,
      env,
      encoding: "utf8",
    });
    assert.equal(
      res.status,
      1,
      `${entry.args.join(" ")} must wait/fail on held lock`,
    );
    assert.match(res.stderr, /check lock:/, entry.args.join(" "));
  }

  // Fast pre-commit static guardrails must NOT block behind the heavy lock.
  const staticRes = spawnSync(
    process.execPath,
    [GUARDRAILS_CLI, "--static", "--only", "a.js", "--root", repo],
    { cwd: repo, env, encoding: "utf8" },
  );
  assert.equal(staticRes.status, 0, staticRes.stderr);
  assert.doesNotMatch(staticRes.stderr, /check lock:/);

  rmSync(dir, { recursive: true, force: true });
});

test("buildproveship-hooks run lowers scheduling priority when setpriority is permitted", () => {
  // Probe whether this environment allows lowering priority (some sandboxes deny setpriority).
  const probe = spawnSync(
    process.execPath,
    [
      "-e",
      `import("node:os").then(os => { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); })`,
    ],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) return;

  const dir = join(root, "nice");
  const basePriority = getPriority(0);
  const target = constants.priority.PRIORITY_BELOW_NORMAL;
  // Ensure parent has normal priority before spawning so we test lowering.
  if (basePriority >= target) {
    try {
      setPriority(0, 0);
    } catch {
      return;
    }
  }
  const res = spawnSync(
    process.execPath,
    [
      HOOKS_CLI,
      "run",
      "--",
      process.execPath,
      "-e",
      `console.log(require("node:os").getPriority(0))`,
    ],
    {
      env: { ...process.env, BPS_CHECK_LOCK_DIR: dir, [HELD_ENV]: "" },
      encoding: "utf8",
    },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.ok(
    Number(res.stdout.trim()) >= target,
    `expected priority >= ${target}, got ${res.stdout}`,
  );

  const optOut = spawnSync(
    process.execPath,
    [
      HOOKS_CLI,
      "run",
      "--",
      process.execPath,
      "-e",
      `console.log(require("node:os").getPriority(0))`,
    ],
    {
      env: {
        ...process.env,
        BPS_CHECK_LOCK_DIR: dir,
        BPS_CHECK_LOCK_NICE: "0",
        [HELD_ENV]: "",
      },
      encoding: "utf8",
    },
  );
  assert.equal(optOut.status, 0, optOut.stderr);
  assert.equal(Number(optOut.stdout.trim()), getPriority(0));
});
