import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  constants,
  getPriority,
  homedir,
  hostname,
  setPriority,
} from "node:os";
import { join } from "node:path";

/** Set on the child of a check that holds the lock, so a nested pre-push or verify does not wait on its own parent. */
export const HELD_ENV = "BPS_CHECK_LOCK_HELD";
const WAIT_STEP_MS = 2_000;
const DEFAULT_MAX_WAIT_MS = 90 * 60_000;

/**
 * One heavy job at a time on a machine (RRDPLAT-211, RRDPLAT-481). Several agent sessions running full checks,
 * installs, builds, lints or test suites at once on the owner's Mac drove load average to 32-70 and stalled Dev.
 * The lock is a directory (mkdir is atomic) holding the owner's pid; a lock whose process is gone is taken over.
 * proper-lockfile does not fit: it keeps its lock fresh with timers, which never fire while the hook blocks in
 * spawnSync, so a long check would lose its lock. `BPS_CHECK_LOCK_DIR` overrides the path (tests).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
function lockPath(env = process.env) {
  return (
    env["BPS_CHECK_LOCK_DIR"] ||
    process.env["BPS_CHECK_LOCK_DIR"] ||
    join(homedir(), ".cache", "bps-check.lock")
  );
}

/**
 * @param {number | undefined} explicit
 * @param {NodeJS.ProcessEnv} env
 * @returns {number}
 */
function resolveMaxWaitMs(explicit, env) {
  if (explicit !== undefined) return explicit;
  const raw = env["BPS_CHECK_LOCK_MAX_WAIT_MS"];
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_MAX_WAIT_MS;
}

/** @param {number} pid */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM";
  }
}

/**
 * @param {string} dir
 * @returns {{ pid: number; host: string; label: string } | undefined}
 */
function readOwner(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "owner.json"), "utf8"));
  } catch {
    // Mid-creation or removed by its owner: treat as unknown and wait one more step.
    return undefined;
  }
}

/** @param {number} ms */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Lower scheduling priority so background agent checks/builds yield CPU to interactive Dev servers on the Mac
 * (RRDPLAT-481). Child processes inherit the lowered priority. Ignored when `BPS_CHECK_LOCK_NICE=0` or when the
 * host sandbox blocks `setpriority`.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function lowerPriority(env = process.env) {
  if (env["BPS_CHECK_LOCK_NICE"] === "0") return;
  const target = constants.priority.PRIORITY_BELOW_NORMAL;
  try {
    if (getPriority(0) < target) setPriority(0, target);
  } catch {
    // Restricted sandboxes may deny setpriority(2); keep running at default priority.
  }
}

/**
 * @param {string} dir
 * @param {string} label
 * @param {number} maxWaitMs
 * @returns {boolean} true when lock acquired, false on wait timeout
 */
function acquireLock(dir, label, maxWaitMs) {
  const startedAt = Date.now();
  let announced = false;
  for (;;) {
    try {
      mkdirSync(dir, { recursive: false });
      break;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
        mkdirSync(join(dir, ".."), { recursive: true });
        continue;
      }
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "EEXIST")
        throw error;
    }
    const owner = readOwner(dir);
    if (owner && owner.host === hostname() && !isAlive(owner.pid)) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - startedAt >= maxWaitMs) {
      console.error(
        `check lock: another check (${owner?.label ?? "unknown"}) still holds ${dir} after ${Math.round(maxWaitMs / 60_000)} min. If no check is running, remove that folder.`,
      );
      return false;
    }
    if (!announced) {
      console.error(
        `check lock: waiting for another check to finish (${owner?.label ?? "starting"}); one heavy job runs at a time on this machine (RRDPLAT-211, RRDPLAT-481).`,
      );
      announced = true;
    }
    sleep(WAIT_STEP_MS);
  }
  try {
    writeFileSync(
      join(dir, "owner.json"),
      JSON.stringify({ pid: process.pid, host: hostname(), label }),
    );
    return true;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/** @param {string} dir */
function releaseLock(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Run `body` while holding the machine-wide check lock; wait for another check to finish first.
 * @param {string} label what is waiting, shown to the other session's user (for example the repo path)
 * @param {(env: NodeJS.ProcessEnv) => number} body runs the check; gets the environment its children must use
 * @param {{ env?: NodeJS.ProcessEnv; maxWaitMs?: number }} [options]
 * @returns {number} the body's exit status, or 1 when the lock was not free within maxWaitMs
 */
export function withCheckLock(label, body, options = {}) {
  const env = options.env ?? process.env;
  if (env[HELD_ENV] === "1") return body(env);
  const dir = lockPath(env);
  const maxWaitMs = resolveMaxWaitMs(options.maxWaitMs, env);
  if (!acquireLock(dir, label, maxWaitMs)) return 1;
  try {
    return body({ ...env, [HELD_ENV]: "1" });
  } finally {
    releaseLock(dir);
  }
}

/**
 * Async variant of {@link withCheckLock} for checks whose body returns a Promise.
 * @param {string} label what is waiting, shown to the other session's user
 * @param {(env: NodeJS.ProcessEnv) => Promise<number>} body
 * @param {{ env?: NodeJS.ProcessEnv; maxWaitMs?: number }} [options]
 * @returns {Promise<number>}
 */
export async function withCheckLockAsync(label, body, options = {}) {
  const env = options.env ?? process.env;
  if (env[HELD_ENV] === "1") return body(env);
  const dir = lockPath(env);
  const maxWaitMs = resolveMaxWaitMs(options.maxWaitMs, env);
  if (!acquireLock(dir, label, maxWaitMs)) return 1;
  try {
    return await body({ ...env, [HELD_ENV]: "1" });
  } finally {
    releaseLock(dir);
  }
}

/**
 * Run an external command under the machine-wide check lock and below-normal priority (RRDPLAT-481).
 * @param {string} label
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string; env?: NodeJS.ProcessEnv; maxWaitMs?: number }} [options]
 * @returns {number}
 */
export function runLocked(label, command, args, options = {}) {
  return withCheckLock(
    label,
    (env) => {
      lowerPriority(env);
      const result = spawnSync(command, args, {
        stdio: "inherit",
        cwd: options.cwd,
        env,
      });
      if (result.error) {
        console.error(`${command}: ${result.error.message}`);
        return 1;
      }
      return result.status ?? 1;
    },
    {
      ...(options.env ? { env: options.env } : {}),
      ...(options.maxWaitMs !== undefined
        ? { maxWaitMs: options.maxWaitMs }
        : {}),
    },
  );
}
