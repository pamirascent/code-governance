// Direct lock-free pass-through for `@pamirascent/code-governance/check-lock` (`package.json` subpath export and
// consumer `buildproveship-hooks run` callers before they drop the wrapper): the machine-wide
// `~/.cache/bps-check.lock` mutex and FIFO queue are retired (RRDPLAT-533).
import { spawnSync } from "node:child_process";

/** Preserved env constant name for callers checking nested execution. */
export const HELD_ENV = "BPS_CHECK_LOCK_HELD";
/** Preserved env constant name for callers passing `--tier` or `BPS_CHECK_LOCK_TIER`. */
export const TIER_ENV = "BPS_CHECK_LOCK_TIER";

/** @typedef {"heavy" | "light"} LockTier */
/** @typedef {{ env?: NodeJS.ProcessEnv; maxWaitMs?: number; maxHoldMs?: number; tier?: LockTier; slots?: number }} LockOptions */

/**
 * Resolve the lock tier from an explicit override, `BPS_CHECK_LOCK_TIER`, or a fallback (default `"heavy"`).
 * @param {LockTier | undefined} explicit
 * @param {NodeJS.ProcessEnv} [env]
 * @param {LockTier} [fallback]
 * @returns {LockTier}
 */
export function resolveLockTier(
  explicit,
  env = process.env,
  fallback = "heavy",
) {
  if (explicit === "heavy" || explicit === "light") return explicit;
  const fromEnv = env[TIER_ENV];
  if (fromEnv === "heavy" || fromEnv === "light") return fromEnv;
  return fallback;
}

/**
 * Kept as a pure helper for callers of `@pamirascent/code-governance/check-lock`.
 * @param {string} _command
 * @param {string[]} [_args]
 * @returns {LockTier}
 */
export function classifyCommandTier(_command, _args = []) {
  return "heavy";
}

/**
 * No-op: process scheduling priority is left untouched now that the machine-wide check lock is retired.
 * @param {NodeJS.ProcessEnv} [_env]
 */
export function lowerPriority(_env = process.env) {}

/**
 * Run `body` directly without acquiring any machine-wide lock.
 * @param {string} _label
 * @param {(env: NodeJS.ProcessEnv) => number} body
 * @param {LockOptions} [options]
 * @returns {number}
 */
export function withCheckLock(_label, body, options = {}) {
  return body(options.env ?? process.env);
}

/**
 * Async variant of {@link withCheckLock}: runs `body` directly without acquiring any lock.
 * @param {string} _label
 * @param {(env: NodeJS.ProcessEnv) => Promise<number>} body
 * @param {LockOptions} [options]
 * @returns {Promise<number>}
 */
export async function withCheckLockAsync(_label, body, options = {}) {
  return body(options.env ?? process.env);
}

/**
 * Run an external command directly without acquiring any machine-wide lock.
 * @param {string} _label
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string } & LockOptions} [options]
 * @returns {number}
 */
export function runLocked(_label, command, args, options = {}) {
  const { cwd, env = process.env } = options;
  const result = spawnSync(command, args, { stdio: "inherit", cwd, env });
  if (result.error) {
    console.error(`${command}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}
