// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: verifies that the retired machine-wide check lock acts as a lock-free pass-through across hooks/check-lock.js, buildproveship-hooks run, and buildproveship-guardrails.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { repo as makeGuardrailsRepo } from "./guardrails-repo.js";
import {
  HELD_ENV,
  TIER_ENV,
  classifyCommandTier,
  lowerPriority,
  resolveLockTier,
  runLocked,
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
 * Spawn an ESM snippet in a child Node process and resolve with `{ code, stderr }`.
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

test("withCheckLock and withCheckLockAsync execute concurrently without creating or waiting on a lock directory", async () => {
  const dir = join(root, "unused-lock");
  const script = `import { withCheckLock, withCheckLockAsync } from ${JSON.stringify(LOCK_MODULE)};
const syncCode = withCheckLock("a", () => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
  return 0;
});
const asyncCode = await withCheckLockAsync("b", async () => 0);
process.exit(syncCode === 0 && asyncCode === 0 ? 0 : 1);`;

  const startedAt = Date.now();
  const results = await Promise.all([
    spawnModule(script, { BPS_CHECK_LOCK_DIR: dir }),
    spawnModule(script, { BPS_CHECK_LOCK_DIR: dir }),
    spawnModule(script, { BPS_CHECK_LOCK_DIR: dir }),
  ]);
  for (const res of results) assert.equal(res.code, 0, res.stderr);
  assert.equal(
    withCheckLock("in-proc", () => 0),
    0,
  );
  assert.equal(await withCheckLockAsync("in-proc", async () => 0), 0);
  assert.equal(existsSync(dir), false);
  assert.ok(Date.now() - startedAt < 5000);
});

test("buildproveship-hooks run and runLocked pass through directly even when a stale lock folder exists", () => {
  const dir = join(root, "existing.lock");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      label: "stale-holder",
    }),
  );
  const env = { ...process.env, BPS_CHECK_LOCK_DIR: dir };

  assert.equal(
    runLocked("direct", process.execPath, ["-e", "process.exit(0)"], { env }),
    0,
  );
  const bad = runLocked("missing", "rrdplat533-nonexistent-bin", [], { env });
  assert.equal(bad, 1);

  const cliRun = spawnSync(
    process.execPath,
    [
      HOOKS_CLI,
      "run",
      "--tier",
      "heavy",
      "--",
      process.execPath,
      "-e",
      "process.exit(0)",
    ],
    { env, encoding: "utf8" },
  );
  assert.equal(cliRun.status, 0, cliRun.stderr);

  const invalidTier = spawnSync(
    process.execPath,
    [HOOKS_CLI, "run", "--tier=bogus", "--", "true"],
    { env, encoding: "utf8" },
  );
  assert.equal(invalidTier.status, 2);
});

test("buildproveship-guardrails runs without acquiring any check lock", async () => {
  const repo = await makeGuardrailsRepo({
    "package.json": JSON.stringify({ name: "fixture", version: "1.0.0" }),
    ".npmrc": "ignore-scripts=true\n",
  });
  const dir = join(root, "guardrails.lock");
  const res = spawnSync(
    process.execPath,
    [GUARDRAILS_CLI, "--static", "--root", repo],
    {
      env: { ...process.env, BPS_CHECK_LOCK_DIR: dir },
      encoding: "utf8",
    },
  );
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.equal(existsSync(dir), false);
});

test("resolveLockTier, classifyCommandTier, and lowerPriority remain safe helpers", () => {
  assert.equal(resolveLockTier(undefined, { [TIER_ENV]: "light" }), "light");
  assert.equal(resolveLockTier("heavy", { [TIER_ENV]: "light" }), "heavy");
  assert.equal(resolveLockTier(undefined, { [TIER_ENV]: "other" }), "heavy");
  assert.equal(classifyCommandTier("npm", ["test"]), "heavy");
  lowerPriority();
});
