import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

/** Set on the child of a check that holds the lock, so a nested pre-push or verify does not wait on its own parent. */
export const HELD_ENV = "BPS_CHECK_LOCK_HELD";
const WAIT_STEP_MS = 2_000;
const DEFAULT_MAX_WAIT_MS = 90 * 60_000;

/**
 * One `npm run check` at a time on a machine (RRDPLAT-211). Several agent sessions running full checks at once on the
 * owner's Mac drove the load average to 70, so unrelated tests hit their timeouts and pushes failed on sound code.
 * The lock is a directory (mkdir is atomic) holding the owner's pid; a lock whose process is gone is taken over.
 * proper-lockfile does not fit: it keeps its lock fresh with timers, which never fire while the hook blocks in
 * spawnSync, so a long check would lose its lock. `BPS_CHECK_LOCK_DIR` overrides the path (tests).
 * @returns {string}
 */
function lockPath() {
  return (
    process.env["BPS_CHECK_LOCK_DIR"] ??
    join(homedir(), ".cache", "bps-check.lock")
  );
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
 * Run `body` while holding the machine-wide check lock; wait for another check to finish first.
 * @param {string} label what is waiting, shown to the other session's user (for example the repo path)
 * @param {(env: NodeJS.ProcessEnv) => number} body runs the check; gets the environment its children must use
 * @param {{ env?: NodeJS.ProcessEnv; maxWaitMs?: number }} [options]
 * @returns {number} the body's exit status, or 1 when the lock was not free within maxWaitMs
 */
export function withCheckLock(label, body, options = {}) {
  const env = options.env ?? process.env;
  if (env[HELD_ENV] === "1") return body(env);
  const dir = lockPath();
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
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
      return 1;
    }
    if (!announced) {
      console.error(
        `check lock: waiting for another check to finish (${owner?.label ?? "starting"}); one check runs at a time on this machine (RRDPLAT-211).`,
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
    return body({ ...env, [HELD_ENV]: "1" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
