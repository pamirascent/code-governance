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
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { constants, getPriority, hostname, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import {
  HELD_ENV,
  TIER_ENV,
  classifyCommandTier,
  resolveLockTier,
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

/**
 * Poll until `predicate()` returns true (up to `timeoutMs`).
 * @param {() => boolean} predicate
 * @param {number} [timeoutMs]
 */
async function waitFor(predicate, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for test condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Spawn an ESM script snippet in a child Node process and resolve with `{ code, stderr }`.
 * @param {string} script
 * @param {Record<string, string>} env
 * @returns {Promise<{ code: number | null; stderr: string }>}
 */
function spawnModule(script, env) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        env: { ...process.env, [HELD_ENV]: "", ...env },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("exit", (code) => resolve({ code, stderr }));
  });
}

/**
 * Initialize a minimal git repository under `root`.
 * @param {string} name
 */
function initGitRepo(name) {
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8" });
  execFileSync("git", ["-C", repo, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", repo, "config", "user.email", "t@example.test"]);
  return repo;
}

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
  const runChild = async (/** @type {string} */ label) =>
    (
      await spawnModule(script, {
        BPS_CHECK_LOCK_DIR: dir,
        LOCK_LABEL: label,
      })
    ).code;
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
  const repo = initGitRepo("contend-repo");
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

test("owner.json records startedAt and expired locks held by a live PID are reclaimed", () => {
  const dir = lockDir("ttl");
  let recordedStartedAt = 0;
  const first = withCheckLock(
    "first",
    () => {
      const owner = JSON.parse(readFileSync(join(dir, "owner.json"), "utf8"));
      recordedStartedAt = owner.startedAt;
      return 0;
    },
    { env: {} },
  );
  assert.equal(first, 0);
  assert.equal(typeof recordedStartedAt, "number");
  assert.ok(Number.isFinite(recordedStartedAt) && recordedStartedAt > 0);

  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      label: "hung-live-holder",
      startedAt: Date.now() - 500,
    }),
  );
  const reclaimed = withCheckLock("reclaimer", () => 0, {
    env: {},
    maxWaitMs: 500,
    maxHoldMs: 50,
  });
  assert.equal(reclaimed, 0);
});

test("releaseLock does not remove a lock reclaimed and owned by another PID", () => {
  const dir = lockDir("owner-checked-release");
  const status = withCheckLock(
    "original-owner",
    () => {
      writeFileSync(
        join(dir, "owner.json"),
        JSON.stringify({
          pid: process.pid + 100_000,
          host: hostname(),
          label: "new-owner",
          startedAt: Date.now(),
        }),
      );
      return 0;
    },
    { env: {} },
  );
  assert.equal(status, 0);
  assert.equal(
    existsSync(dir),
    true,
    "reclaimed lock directory owned by another PID must stay intact",
  );
  rmSync(dir, { recursive: true, force: true });
});

test("BPS_CHECK_LOCK_SLOTS=2 allows two concurrent checks while a third waits", async () => {
  const dir = join(root, "multi-slot");
  const activeLog = join(root, "multi-slot.log");
  const script = `import { appendFileSync } from "node:fs";
import { withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
const holdMs = Number(process.env.HOLD_MS ?? "600");
const code = await withCheckLockAsync(process.env.LOCK_LABEL ?? "slot", async () => {
  appendFileSync(${JSON.stringify(activeLog)}, "start:" + process.env.LOCK_LABEL + "\\n");
  await new Promise((resolve) => setTimeout(resolve, holdMs));
  appendFileSync(${JSON.stringify(activeLog)}, "end:" + process.env.LOCK_LABEL + "\\n");
  return 0;
});
process.exit(code);`;

  const runSlot = (
    /** @type {string} */ label,
    /** @type {string} */ waitMs,
    /** @type {number} */ holdMs = 600,
  ) =>
    spawnModule(script, {
      BPS_CHECK_LOCK_DIR: dir,
      BPS_CHECK_LOCK_SLOTS: "2",
      BPS_CHECK_LOCK_MAX_WAIT_MS: waitMs,
      LOCK_LABEL: label,
      HOLD_MS: String(holdMs),
    });

  const [a, b] = await Promise.all([
    runSlot("s1", "5000"),
    runSlot("s2", "5000"),
  ]);
  assert.equal(a.code, 0);
  assert.equal(b.code, 0);
  const lines = readFileSync(activeLog, "utf8").trim().split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith("start:") && lines[1].startsWith("start:"));

  // While 2 slots are occupied, a 3rd caller sees both busy and times out when maxWaitMs is tiny.
  const hold1 = runSlot("h1", "5000", 2000);
  const hold2 = runSlot("h2", "5000", 2000);
  await waitFor(() => {
    if (!existsSync(activeLog)) return false;
    const text = readFileSync(activeLog, "utf8");
    return text.includes("start:h1\n") && text.includes("start:h2\n");
  });
  const third = await runSlot("h3", "1");
  assert.equal(third.code, 1);
  assert.match(third.stderr, /2 heavy slots in use/);
  await Promise.all([hold1, hold2]);
});

test("SIGTERM while holding the lock releases the lock directory", async () => {
  const dir = join(root, "sigterm-lock");
  const readyFile = join(root, "sigterm-ready");
  const script = `import { writeFileSync } from "node:fs";
import { withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
await withCheckLockAsync("sigterm-holder", async () => {
  writeFileSync(${JSON.stringify(readyFile)}, "ready");
  await new Promise((resolve) => setTimeout(resolve, 30_000));
  return 0;
});`;

  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, BPS_CHECK_LOCK_DIR: dir, [HELD_ENV]: "" },
    stdio: "ignore",
  });
  await waitFor(() => existsSync(readyFile), 5000);
  assert.equal(existsSync(dir), true);

  child.kill("SIGTERM");
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 143);
  assert.equal(existsSync(dir), false, "lock directory released on SIGTERM");
});

test("buildproveship-hooks verify prints hosted-merge-gate guidance before running", () => {
  const dir = join(root, "hosted-verify-lock");
  const repo = join(root, "hosted-verify-repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({
      name: "hosted-verify-fixture",
      version: "1.0.0",
      scripts: { check: "node -e 'process.exit(0)'" },
      "buildproveship-hooks": {
        "hosted-status-check": "ci / ci",
        "push-policy": "hosted-merge-gate",
      },
    }),
  );
  const res = spawnSync(process.execPath, [HOOKS_CLI, "verify"], {
    cwd: repo,
    env: { ...process.env, BPS_CHECK_LOCK_DIR: dir, [HELD_ENV]: "" },
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stderr, /uses hosted-merge-gate/);
});

test("classifyCommandTier separates heavy full-suite jobs from light checks", () => {
  const heavyCases = [
    ["npm", ["run", "check"]],
    ["pnpm", ["run", "check"]],
    ["npm", ["run", "verify"]],
    ["npm", ["run", "verify-clean"]],
    ["npm", ["run", "test:coverage"]],
    ["npm", ["run", "test:e2e"]],
    ["npm", ["run", "check:guardrails"]],
    ["npm", ["run", "build"]],
    ["npm", ["test"]],
    ["npm", ["ci"]],
    ["npm", ["run", "lint"]],
    ["npx", ["eslint", "."]],
    ["node", ["--test", "--test-concurrency=4", "test/*.test.js"]],
    ["node", ["-e", "process.exit(0)"]],
    ["npx", ["vitest", "run", "--coverage", "src/a.test.ts"]],
    ["buildproveship-guardrails", []],
  ];
  for (const [cmd, args] of heavyCases) {
    assert.equal(
      classifyCommandTier(String(cmd), /** @type {string[]} */ (args)),
      "heavy",
      `${String(cmd)} ${/** @type {string[]} */ (args).join(" ")} should be heavy`,
    );
  }

  const lightCases = [
    ["npm", ["run", "format:check"]],
    ["pnpm", ["format:check"]],
    ["npx", ["prettier", "--check", "."]],
    ["npx", ["eslint", "hooks/check-lock.js"]],
    ["npm", ["run", "lint", "--", "hooks/check-lock.js"]],
    ["node", ["--test", "test/check-lock.test.js"]],
    ["npx", ["vitest", "run", "src/a.test.ts"]],
    ["buildproveship-guardrails", ["--static", "--only", "a.js"]],
  ];
  for (const [cmd, args] of lightCases) {
    assert.equal(
      classifyCommandTier(String(cmd), /** @type {string[]} */ (args)),
      "light",
      `${String(cmd)} ${/** @type {string[]} */ (args).join(" ")} should be light`,
    );
  }

  assert.equal(resolveLockTier(undefined, { [TIER_ENV]: "light" }), "light");
  assert.equal(
    resolveLockTier("heavy", { [TIER_ENV]: "light" }),
    "heavy",
    "explicit tier wins over env override",
  );
  assert.equal(resolveLockTier(undefined, { [TIER_ENV]: "invalid" }), "heavy");
});

test("light-tier CLI runs and changed-file lint do not block behind a held heavy lock", () => {
  const dir = createHeldLock("two-tier-isolation");
  const repo = initGitRepo("two-tier-repo");
  writeFileSync(
    join(repo, "eslint.config.js"),
    "export default [{ rules: {} }];\n",
  );
  writeFileSync(join(repo, "base.js"), "export const base = 1;\n");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "commit", "-qm", "RRDPLAT-510: base"]);
  execFileSync("git", [
    "-C",
    repo,
    "update-ref",
    "refs/remotes/origin/main",
    "HEAD",
  ]);
  execFileSync("git", ["-C", repo, "checkout", "-qb", "feature/RRDPLAT-510-t"]);
  writeFileSync(join(repo, "changed.js"), "export const changed = 2;\n");
  execFileSync("git", ["-C", repo, "add", "changed.js"]);
  execFileSync("git", ["-C", repo, "commit", "-qm", "RRDPLAT-510: changed"]);

  const singleTestFile = join(repo, "fast.test.js");
  writeFileSync(
    singleTestFile,
    'import test from "node:test"; test("ok", () => {});\n',
  );

  const baseEnv = {
    ...process.env,
    BPS_CHECK_LOCK_DIR: dir,
    BPS_CHECK_LOCK_MAX_WAIT_MS: "1",
    [HELD_ENV]: "",
    [TIER_ENV]: "",
  };

  const lightCliCases = [
    ["run", "--tier", "light", "--", process.execPath, "-e", "process.exit(0)"],
    ["run", "--tier=light", "--", process.execPath, "-e", "process.exit(0)"],
    ["run", "--", process.execPath, "--test", singleTestFile],
    ["lint"],
  ];
  for (const args of lightCliCases) {
    const env =
      args[0] === "lint" ? { ...baseEnv, BPS_LINT_SCOPE: "changed" } : baseEnv;
    const res = spawnSync(process.execPath, [HOOKS_CLI, ...args], {
      cwd: repo,
      env,
      encoding: "utf8",
    });
    assert.equal(
      res.status,
      0,
      `${args.join(" ")} must succeed in light tier: ${res.stderr}`,
    );
  }

  const envOverrideRes = spawnSync(
    process.execPath,
    [HOOKS_CLI, "run", "--", process.execPath, "-e", "process.exit(0)"],
    {
      cwd: repo,
      env: { ...baseEnv, [TIER_ENV]: "light" },
      encoding: "utf8",
    },
  );
  assert.equal(envOverrideRes.status, 0, envOverrideRes.stderr);

  // Explicit --tier heavy overrides an auto-classified light command and contends on heavy lock.
  const forcedHeavy = spawnSync(
    process.execPath,
    [
      HOOKS_CLI,
      "run",
      "--tier",
      "heavy",
      "--",
      process.execPath,
      "--test",
      singleTestFile,
    ],
    { cwd: repo, env: baseEnv, encoding: "utf8" },
  );
  assert.equal(forcedHeavy.status, 1);
  assert.match(forcedHeavy.stderr, /check lock: \[heavy\]/);

  for (const badArgs of [
    ["run", "--tier", "bogus", "--", process.execPath, "-e", "0"],
    ["run", "--tier"],
  ]) {
    const bad = spawnSync(process.execPath, [HOOKS_CLI, ...badArgs], {
      cwd: repo,
      env: baseEnv,
      encoding: "utf8",
    });
    assert.equal(bad.status, 2);
  }

  rmSync(dir, { recursive: true, force: true });
});

test("light tier uses its own bounded slot pool (default 3, configurable via BPS_CHECK_LOCK_LIGHT_SLOTS)", async () => {
  const dir = join(root, "light-pool");
  const activeLog = join(root, "light-pool.log");
  const releaseFile = join(root, "light-pool-release");
  const script = `import { appendFileSync, existsSync } from "node:fs";
import { withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
const holdMs = Number(process.env.HOLD_MS ?? "400");
const code = await withCheckLockAsync(process.env.LOCK_LABEL ?? "light", async () => {
  appendFileSync(${JSON.stringify(activeLog)}, "start:" + process.env.LOCK_LABEL + "\\n");
  if (process.env.RELEASE_FILE) {
    const deadline = Date.now() + 15_000;
    while (!existsSync(process.env.RELEASE_FILE) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } else {
    await new Promise((resolve) => setTimeout(resolve, holdMs));
  }
  appendFileSync(${JSON.stringify(activeLog)}, "end:" + process.env.LOCK_LABEL + "\\n");
  return 0;
}, { tier: "light" });
process.exit(code);`;

  const runLight = (
    /** @type {string} */ label,
    /** @type {Record<string, string>} */ extraEnv = {},
  ) =>
    spawnModule(script, {
      BPS_CHECK_LOCK_DIR: dir,
      LOCK_LABEL: label,
      ...extraEnv,
    });

  // Default 3 light slots allow 3 concurrent runs before any finishes.
  const p1 = runLight("l1", { RELEASE_FILE: releaseFile });
  const p2 = runLight("l2", { RELEASE_FILE: releaseFile });
  const p3 = runLight("l3", { RELEASE_FILE: releaseFile });
  await waitFor(
    () =>
      existsSync(activeLog) &&
      readFileSync(activeLog, "utf8")
        .trim()
        .split("\n")
        .filter((l) => l.startsWith("start:")).length === 3,
    15_000,
  );
  writeFileSync(releaseFile, "go");
  const trio = await Promise.all([p1, p2, p3]);
  assert.deepEqual(
    trio.map((r) => r.code),
    [0, 0, 0],
  );
  const lines = readFileSync(activeLog, "utf8").trim().split("\n");
  assert.equal(lines.length, 6);
  assert.ok(
    lines[0]?.startsWith("start:") &&
      lines[1]?.startsWith("start:") &&
      lines[2]?.startsWith("start:"),
  );

  // Bounded by BPS_CHECK_LOCK_LIGHT_SLOTS=2: 3rd waiter sees 2 light slots in use.
  const holdA = runLight("la", {
    BPS_CHECK_LOCK_LIGHT_SLOTS: "2",
    HOLD_MS: "2000",
  });
  const holdB = runLight("lb", {
    BPS_CHECK_LOCK_LIGHT_SLOTS: "2",
    HOLD_MS: "2000",
  });
  await waitFor(() => {
    if (!existsSync(activeLog)) return false;
    const text = readFileSync(activeLog, "utf8");
    return text.includes("start:la\n") && text.includes("start:lb\n");
  });
  const third = await runLight("lc", {
    BPS_CHECK_LOCK_LIGHT_SLOTS: "2",
    BPS_CHECK_LOCK_MAX_WAIT_MS: "1",
  });
  assert.equal(third.code, 1);
  assert.match(third.stderr, /2 light slots in use/);
  await Promise.all([holdA, holdB]);
});

test("nested lock re-entrancy: heavy covers light, while light still acquires heavy", () => {
  const dir = createHeldLock("nested-tiers");
  // Inside heavy lock (HELD_ENV="1"), nested light and heavy both pass without waiting.
  const insideHeavy = withCheckLock(
    "outer-heavy",
    (env) => {
      assert.equal(env[HELD_ENV], "1");
      return withCheckLock("inner-light", () => 11, {
        env,
        tier: "light",
        maxWaitMs: 1,
      });
    },
    { env: { [HELD_ENV]: "1" }, maxWaitMs: 1 },
  );
  assert.equal(insideHeavy, 11);

  // Inside light lock (HELD_ENV="light"), nested light skips lock, while nested heavy still contends.
  const lightStatus = withCheckLock(
    "outer-light",
    (env) => {
      assert.equal(env[HELD_ENV], "light");
      const nestedLight = withCheckLock("inner-light", () => 5, {
        env,
        tier: "light",
        maxWaitMs: 1,
      });
      assert.equal(nestedLight, 5);
      const nestedHeavy = withCheckLock("inner-heavy", () => 99, {
        env,
        tier: "heavy",
        maxWaitMs: 1,
      });
      assert.equal(nestedHeavy, 1);
      return 0;
    },
    { env: { BPS_CHECK_LOCK_DIR: dir }, tier: "light" },
  );
  assert.equal(lightStatus, 0);
  rmSync(dir, { recursive: true, force: true });
});

test("FIFO wait queue serves waiters strictly in ticket order and reports holder/position", async () => {
  const dir = join(root, "fifo-order");
  const qDir = `${dir}.queue`;
  const orderLog = join(root, "fifo-order.log");
  const releaseFlag = join(root, "fifo-release.flag");
  const script = `import { appendFileSync, existsSync } from "node:fs";
import { withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
const code = await withCheckLockAsync(process.env.LOCK_LABEL ?? "job", async () => {
  appendFileSync(${JSON.stringify(orderLog)}, (process.env.LOCK_LABEL ?? "") + "\\n");
  if (process.env.WAIT_FOR_RELEASE === "1") {
    const deadline = Date.now() + 10_000;
    while (!existsSync(${JSON.stringify(releaseFlag)}) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } else {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return 0;
});
process.exit(code);`;

  const spawnJob = (
    /** @type {string} */ label,
    /** @type {boolean} */ waitForRelease = false,
  ) =>
    spawnModule(script, {
      BPS_CHECK_LOCK_DIR: dir,
      LOCK_LABEL: label,
      WAIT_FOR_RELEASE: waitForRelease ? "1" : "0",
    });

  const holder = spawnJob("holder-0", true);
  await waitFor(() => existsSync(join(dir, "owner.json")));

  const w1 = spawnJob("waiter-1");
  await waitFor(() => existsSync(qDir) && readdirSync(qDir).length >= 1);
  const w2 = spawnJob("waiter-2");
  await waitFor(() => readdirSync(qDir).length >= 2);
  const w3 = spawnJob("waiter-3");
  await waitFor(() => readdirSync(qDir).length >= 3);

  writeFileSync(releaseFlag, "go");

  const results = await Promise.all([holder, w1, w2, w3]);
  assert.deepEqual(
    results.map((r) => r.code),
    [0, 0, 0, 0],
  );
  assert.deepEqual(readFileSync(orderLog, "utf8").trim().split("\n"), [
    "holder-0",
    "waiter-1",
    "waiter-2",
    "waiter-3",
  ]);
  assert.match(results[1].stderr, /waiting in FIFO queue \(position 1\/1\)/);
  assert.match(results[1].stderr, /holder-0 \(pid \d+, held \d+s\)/);
  assert.match(results[2].stderr, /waiting in FIFO queue \(position 2\/2\)/);
  assert.match(results[3].stderr, /waiting in FIFO queue \(position 3\/3\)/);
  assert.equal(existsSync(qDir), false);
});

test("FIFO wait queue auto-prunes dead PIDs and stale tickets", () => {
  const dir = lockDir("fifo-prune");
  const qDir = `${dir}.queue`;
  mkdirSync(qDir, { recursive: true });
  const deadTicket = join(
    qDir,
    "000000000000001-00000000000000000001-0000001-aaa111.json",
  );
  const staleTicket = join(
    qDir,
    "000000000000002-00000000000000000002-0000002-bbb222.json",
  );
  writeFileSync(
    deadTicket,
    JSON.stringify({
      pid: 2 ** 22 + 12345,
      host: hostname(),
      label: "dead-waiter",
      tier: "heavy",
      enqueuedAt: 1,
    }),
  );
  writeFileSync(
    staleTicket,
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      label: "stale-waiter",
      tier: "heavy",
      enqueuedAt: 2,
    }),
  );
  const past = new Date(Date.now() - 60_000);
  utimesSync(staleTicket, past, past);

  const status = withCheckLock("fresh-caller", () => 0, {
    env: {},
    maxWaitMs: 1,
  });
  assert.equal(status, 0);
  assert.equal(existsSync(deadTicket), false);
  assert.equal(existsSync(staleTicket), false);
});

test("SIGTERM while waiting in the FIFO queue removes the waiter ticket", async () => {
  const dir = createHeldLock("sigterm-queue");
  const qDir = `${dir}.queue`;
  const script = `import { withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
await withCheckLockAsync("queued-waiter", async () => 0);`;

  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, BPS_CHECK_LOCK_DIR: dir, [HELD_ENV]: "" },
    stdio: "ignore",
  });
  await waitFor(() => existsSync(qDir) && readdirSync(qDir).length === 1, 5000);
  assert.equal(existsSync(qDir), true);

  child.kill("SIGTERM");
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 143);
  assert.equal(
    existsSync(qDir) ? readdirSync(qDir).length : 0,
    0,
    "waiter ticket removed on SIGTERM",
  );
  rmSync(dir, { recursive: true, force: true });
});
