import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import {
  constants,
  getPriority,
  homedir,
  hostname,
  setPriority,
} from "node:os";
import { basename, dirname, join } from "node:path";

/** Set on the child of a check that holds the lock, so a nested pre-push or verify does not wait on its own parent. */
export const HELD_ENV = "BPS_CHECK_LOCK_HELD";
/** Override the lock tier (`heavy` or `light`) for `buildproveship-hooks run` and lock callers. */
export const TIER_ENV = "BPS_CHECK_LOCK_TIER";

const WAIT_STEP_MS = 200;
const PROGRESS_LOG_INTERVAL_MS = 30_000;
const DEFAULT_MAX_WAIT_MS = 90 * 60_000;
const DEFAULT_MAX_HOLD_MS = 20 * 60_000;
const DEFAULT_LIGHT_MAX_HOLD_MS = 5 * 60_000;
const DEFAULT_HEAVY_SLOTS = 1;
const MAX_HEAVY_SLOTS = 4;
const DEFAULT_LIGHT_SLOTS = 3;
const MAX_LIGHT_SLOTS = 6;
const QUEUE_STALE_MS = 30_000;
const CORRUPT_TICKET_GRACE_MS = 5_000;

const LINTABLE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const LIGHT_SCRIPTS = new Set(
  "format:check format check:format prettier prettier:check lint:changed lint:staged".split(
    " ",
  ),
);
const PNPM_BUILTIN_SUBCOMMANDS = new Set(
  "install i ci add remove rm update up test t exec dlx prune rebuild store audit publish pack build".split(
    " ",
  ),
);
const ESLINT_VALUE_FLAGS = new Set(
  "-c --config --cache-location --cache-strategy --max-warnings -f --format --ext --parser --parser-options --plugin --rule --rulesdir --ignore-path --ignore-pattern --resolve-plugins-relative-to -o --output-file".split(
    " ",
  ),
);
const NODE_TEST_VALUE_FLAGS = new Set(
  "--test-concurrency --test-name-pattern --test-skip-pattern --test-reporter --test-reporter-destination --test-shard --test-timeout --import -r --require --loader --experimental-loader -C --conditions --env-file --env-file-if-exists".split(
    " ",
  ),
);
const NPX_SKIP_FLAGS = new Set(
  "-y --yes --no --no-install -q --quiet".split(" "),
);
const PKG_SKIP_FLAGS = new Set(["-s", "--silent", "--if-present"]);
const PKG_VALUE_FLAGS = new Set(["-w", "--workspace", "--prefix", "-C"]);

/** @typedef {"heavy" | "light"} LockTier */
/** @typedef {{ pid: number; host: string; label: string; tier?: LockTier; startedAt?: number; token?: string }} LockOwner */
/** @typedef {{ pid: number; host: string; label: string; tier?: LockTier; enqueuedAt?: number }} QueueTicket */
/** @typedef {{ name: string; path: string; ticket: QueueTicket | undefined; mtimeMs: number }} QueueEntry */
/** @typedef {{ env?: NodeJS.ProcessEnv; maxWaitMs?: number; maxHoldMs?: number; tier?: LockTier; slots?: number }} LockOptions */

/**
 * Two-tier, FIFO-queued machine-wide check lock (RRDPLAT-211, RRDPLAT-481, RRDPLAT-510).
 * Heavy full-suite jobs serialize on a bounded heavy slot pool (`BPS_CHECK_LOCK_SLOTS`, 1..4, default 1), while fast
 * light jobs (`format:check`, changed-file `lint`, single-file tests) use a separate bounded light pool
 * (`BPS_CHECK_LOCK_LIGHT_SLOTS`, 1..6, default 3) so they do not block behind long heavy runs. Waiters enqueue an
 * atomic FIFO ticket in `<tierDir>.queue` (dead PIDs and stale tickets auto-prune) and receive clear holder/position
 * status. Active locks auto-reclaim after `BPS_CHECK_LOCK_MAX_HOLD_MS` (default 20 min heavy, 5 min light) and clean
 * up on `SIGINT`/`SIGTERM` with owner-verified release. `BPS_CHECK_LOCK_DIR` overrides the base path (tests).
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

/** @param {string} baseDir @param {LockTier} tier */
function tierBasePath(baseDir, tier) {
  return tier === "light" ? `${baseDir}.light` : baseDir;
}

/** @param {string} tierDir */
function queuePath(tierDir) {
  return `${tierDir}.queue`;
}

/** @param {number | undefined} explicit @param {NodeJS.ProcessEnv} env @param {string} envKey @param {number} fallback */
function resolvePositiveMs(explicit, env, envKey, fallback) {
  if (explicit !== undefined) return explicit;
  const raw = env[envKey];
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

/** @param {LockTier} tier @param {number | undefined} explicit @param {NodeJS.ProcessEnv} env */
function resolveSlots(tier, explicit, env) {
  const fallback = tier === "light" ? DEFAULT_LIGHT_SLOTS : DEFAULT_HEAVY_SLOTS;
  const max = tier === "light" ? MAX_LIGHT_SLOTS : MAX_HEAVY_SLOTS;
  const envKey =
    tier === "light" ? "BPS_CHECK_LOCK_LIGHT_SLOTS" : "BPS_CHECK_LOCK_SLOTS";
  const candidate = explicit ?? (env[envKey] ? Number(env[envKey]) : undefined);
  if (
    candidate === undefined ||
    !Number.isInteger(candidate) ||
    candidate < 1
  ) {
    return fallback;
  }
  return Math.min(candidate, max);
}

/** @param {string} tierDir @param {number} slots */
function slotDirs(tierDir, slots) {
  return Array.from({ length: slots }, (_, index) =>
    index === 0 ? tierDir : `${tierDir}.slot-${index}`,
  );
}

/** @param {string} token */
function isExplicitFileArg(token) {
  return (
    token.length > 0 &&
    !token.startsWith("-") &&
    !token.includes("*") &&
    token !== "." &&
    token !== "./"
  );
}

/** @param {string[]} args @param {Set<string>} valueFlags */
function collectPositionals(args, valueFlags) {
  /** @type {string[]} */
  const positionals = [];
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (!afterDoubleDash && arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith("-")) {
      if (!arg.includes("=") && valueFlags.has(arg)) i += 1;
      continue;
    }
    positionals.push(arg);
  }
  return positionals;
}

/** @param {string} command @param {string[]} args */
function unwrapRunner(command, args) {
  let cmd = basename(command);
  let rest = [...args];
  for (let depth = 0; depth < 3; depth += 1) {
    if (cmd === "npx" || cmd === "pnpx") {
      let i = 0;
      while (i < rest.length) {
        const token = rest[i] ?? "";
        if (token === "--") {
          i += 1;
          break;
        }
        if ((token === "-p" || token === "--package") && i + 1 < rest.length) {
          i += 2;
          continue;
        }
        if (NPX_SKIP_FLAGS.has(token) || token.startsWith("-")) {
          i += 1;
          continue;
        }
        break;
      }
      if (i >= rest.length) return { cmd, args: rest };
      cmd = basename(rest[i] ?? "");
      rest = rest.slice(i + 1);
      continue;
    }
    if ((cmd === "pnpm" || cmd === "npm") && rest[0] === "exec") {
      const i = rest[1] === "--" ? 2 : 1;
      if (i >= rest.length) return { cmd, args: rest };
      cmd = basename(rest[i] ?? "");
      rest = rest.slice(i + 1);
      continue;
    }
    break;
  }
  return { cmd, args: rest };
}

/** @param {string} pkgManager @param {string[]} args */
function extractPackageScript(pkgManager, args) {
  let i = 0;
  while (i < args.length) {
    const token = args[i] ?? "";
    if (
      PKG_SKIP_FLAGS.has(token) ||
      token.startsWith("--workspace=") ||
      token.startsWith("--prefix=")
    ) {
      i += 1;
      continue;
    }
    if (PKG_VALUE_FLAGS.has(token) && i + 1 < args.length) {
      i += 2;
      continue;
    }
    break;
  }
  const sub = args[i];
  if (!sub) return undefined;
  if (sub === "run" || sub === "run-script") {
    let j = i + 1;
    while (j < args.length && PKG_SKIP_FLAGS.has(args[j] ?? "")) j += 1;
    const script = args[j];
    if (!script) return undefined;
    const tail = args.slice(j + 1);
    return { script, scriptArgs: tail[0] === "--" ? tail.slice(1) : tail };
  }
  if (
    pkgManager === "pnpm" &&
    !sub.startsWith("-") &&
    !PNPM_BUILTIN_SUBCOMMANDS.has(sub)
  ) {
    const tail = args.slice(i + 1);
    return { script: sub, scriptArgs: tail[0] === "--" ? tail.slice(1) : tail };
  }
  return undefined;
}

/**
 * Classify a command invocation into `"light"` (fast, bounded light-slot pool) or `"heavy"` (serial heavy pool).
 * Conservative by default: full-repo checks, builds, installs, typechecks, coverage runs, and unknown commands stay `"heavy"`.
 * @param {string} command
 * @param {string[]} [args]
 * @returns {LockTier}
 */
export function classifyCommandTier(command, args = []) {
  const { cmd, args: innerArgs } = unwrapRunner(command, args);
  if (cmd === "prettier") return "light";

  if (cmd === "buildproveship-guardrails") {
    return innerArgs.includes("--static") ? "light" : "heavy";
  }

  if (cmd === "eslint") {
    const targets = collectPositionals(innerArgs, ESLINT_VALUE_FLAGS);
    return targets.length > 0 &&
      targets.every((t) => isExplicitFileArg(t) && LINTABLE_FILE.test(t))
      ? "light"
      : "heavy";
  }

  if (cmd === "node") {
    if (
      innerArgs.includes("--test") &&
      !innerArgs.includes("--experimental-test-coverage")
    ) {
      const targets = collectPositionals(innerArgs, NODE_TEST_VALUE_FLAGS);
      if (
        targets.length === 1 &&
        isExplicitFileArg(targets[0] ?? "") &&
        LINTABLE_FILE.test(targets[0] ?? "")
      ) {
        return "light";
      }
      return "heavy";
    }
    const nonFlags = collectPositionals(innerArgs, NODE_TEST_VALUE_FLAGS);
    if (
      (nonFlags[0] ?? "").endsWith("guardrails/cli.js") &&
      innerArgs.includes("--static")
    ) {
      return "light";
    }
    return "heavy";
  }

  if (cmd === "vitest" || cmd === "jest") {
    if (
      innerArgs.some(
        (arg) => arg === "--coverage" || arg.startsWith("--coverage="),
      )
    ) {
      return "heavy";
    }
    const positionals = collectPositionals(
      innerArgs,
      new Set(["-c", "--config", "-t", "--testNamePattern"]),
    ).filter(
      (token, index) => !(cmd === "vitest" && index === 0 && token === "run"),
    );
    return positionals.length === 1 &&
      isExplicitFileArg(positionals[0] ?? "") &&
      TEST_FILE.test(positionals[0] ?? "")
      ? "light"
      : "heavy";
  }

  if (cmd === "npm" || cmd === "pnpm" || cmd === "yarn") {
    const extracted = extractPackageScript(cmd, innerArgs);
    if (!extracted) return "heavy";
    if (LIGHT_SCRIPTS.has(extracted.script)) return "light";
    if (extracted.script === "lint") {
      const targets = collectPositionals(
        extracted.scriptArgs,
        ESLINT_VALUE_FLAGS,
      );
      if (
        targets.length > 0 &&
        targets.every((t) => isExplicitFileArg(t) && LINTABLE_FILE.test(t))
      ) {
        return "light";
      }
    }
    return "heavy";
  }

  return "heavy";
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

/** @param {string} dir @returns {LockOwner | undefined} */
function readOwner(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "owner.json"), "utf8"));
  } catch {
    // Mid-creation or removed by its owner: treat as unknown and wait one more step.
    return undefined;
  }
}

/** @param {string} path @returns {number | undefined} */
function readMtimeMs(path) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

/** @param {string} dir @param {LockOwner | undefined} owner */
function ownerStartedAtMs(dir, owner) {
  if (
    owner &&
    typeof owner.startedAt === "number" &&
    Number.isFinite(owner.startedAt)
  ) {
    return owner.startedAt;
  }
  return readMtimeMs(dir);
}

/** @param {string} dir @param {LockOwner | undefined} owner @param {number} maxHoldMs */
function isStaleLock(dir, owner, maxHoldMs) {
  if (owner && owner.host === hostname() && !isAlive(owner.pid)) return true;
  const startedAt = ownerStartedAtMs(dir, owner);
  return startedAt !== undefined && Date.now() - startedAt >= maxHoldMs;
}

/** @param {number} ms */
function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

/** @param {number} maxWaitMs */
function formatWaitLimit(maxWaitMs) {
  return maxWaitMs >= 60_000
    ? `${Math.round(maxWaitMs / 60_000)} min`
    : `${Math.max(0, Math.round(maxWaitMs / 1000))}s`;
}

/** @param {string} dir @param {LockOwner | undefined} owner */
function formatHolder(dir, owner) {
  if (!owner) return "starting";
  const startedAt = ownerStartedAtMs(dir, owner);
  const age =
    startedAt === undefined
      ? ""
      : `, held ${formatDuration(Date.now() - startedAt)}`;
  return `${owner.label} (pid ${owner.pid}${age})`;
}

/** @param {LockTier} tier @param {number} slots */
function formatCapacity(tier, slots) {
  return slots === 1
    ? `one ${tier} job runs at a time`
    : `${slots} ${tier} slots in use`;
}

/** @param {{ dir: string; owner: LockOwner | undefined }[]} busy @param {QueueEntry[]} queue @param {string | undefined} selfTicketName */
function formatBusySummary(busy, queue, selfTicketName) {
  if (busy.length > 0) {
    return busy.map((entry) => formatHolder(entry.dir, entry.owner)).join("; ");
  }
  const head = queue.find((entry) => entry.name !== selfTicketName);
  return head?.ticket
    ? `FIFO queue head ${head.ticket.label} (pid ${head.ticket.pid})`
    : "pending handoff";
}

/** @param {number} ms */
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** @param {number} ms @returns {Promise<void>} */
function sleepAsync(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
 * @param {string} qDir
 * @param {string} label
 * @param {LockTier} tier
 * @returns {{ name: string; path: string }}
 */
function enqueueTicket(qDir, label, tier) {
  const payload = JSON.stringify({
    pid: process.pid,
    host: hostname(),
    label,
    tier,
    enqueuedAt: Date.now(),
  });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const name = `${String(Date.now()).padStart(15, "0")}-${String(process.hrtime.bigint()).padStart(20, "0")}-${String(process.pid).padStart(7, "0")}-${randomBytes(3).toString("hex")}.json`;
    const filePath = join(qDir, name);
    try {
      writeFileSync(filePath, payload, { flag: "wx" });
      return { name, path: filePath };
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      if (code === "ENOENT") {
        mkdirSync(qDir, { recursive: true });
        continue;
      }
      if (code === "EEXIST") continue;
      throw error;
    }
  }
  throw new Error(`check lock: unable to allocate FIFO ticket in ${qDir}`);
}

/**
 * Refresh the waiter ticket's mtime so live waiters are never pruned as stale.
 * @param {string} ticketPath
 * @returns {boolean}
 */
function touchTicket(ticketPath) {
  const now = new Date();
  try {
    utimesSync(ticketPath, now, now);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string | undefined} ticketPath
 * @param {string} qDir
 */
function removeTicket(ticketPath, qDir) {
  if (ticketPath) {
    rmSync(ticketPath, { force: true });
  }
  try {
    rmdirSync(qDir);
  } catch {
    // Expected when other waiters still have tickets or the queue directory was already removed.
  }
}

/**
 * Read FIFO queue tickets in deterministic ticket order, auto-pruning dead PIDs and stale entries.
 * @param {string} qDir
 * @returns {QueueEntry[]}
 */
function readAndPruneQueue(qDir) {
  /** @type {string[]} */
  let names;
  try {
    names = readdirSync(qDir)
      .filter((name) => name.endsWith(".json") && !name.startsWith("."))
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (code === "ENOENT") return [];
    throw error;
  }

  const now = Date.now();
  /** @type {QueueEntry[]} */
  const active = [];
  for (const name of names) {
    const path = join(qDir, name);
    const mtimeMs = readMtimeMs(path);
    if (mtimeMs === undefined) continue;
    /** @type {QueueTicket | undefined} */
    let ticket;
    try {
      ticket = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      if (now - mtimeMs >= CORRUPT_TICKET_GRACE_MS) {
        rmSync(path, { force: true });
      }
      continue;
    }
    const deadLocalPid =
      ticket &&
      ticket.host === hostname() &&
      typeof ticket.pid === "number" &&
      !isAlive(ticket.pid);
    const staleTicket = now - mtimeMs >= QUEUE_STALE_MS;
    if (deadLocalPid || staleTicket) {
      rmSync(path, { force: true });
      continue;
    }
    active.push({ name, path, ticket, mtimeMs });
  }
  return active;
}

/**
 * @param {string} dir
 * @param {number} maxHoldMs
 * @returns {{ claimed: true } | { claimed: false; owner: LockOwner | undefined }}
 */
function tryClaimSlot(dir, maxHoldMs) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      mkdirSync(dir, { recursive: false });
      return { claimed: true };
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      if (code === "ENOENT") {
        mkdirSync(dirname(dir), { recursive: true });
        continue;
      }
      if (code !== "EEXIST") throw error;
    }
    const owner = readOwner(dir);
    if (isStaleLock(dir, owner, maxHoldMs)) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    return { claimed: false, owner };
  }
  return { claimed: false, owner: readOwner(dir) };
}

/**
 * Inspect all slots for active holders without creating directories.
 * @param {string[]} dirs
 * @param {number} maxHoldMs
 * @returns {{ busy: { dir: string; owner: LockOwner | undefined }[]; openSlots: number }}
 */
function inspectSlots(dirs, maxHoldMs) {
  /** @type {{ dir: string; owner: LockOwner | undefined }[]} */
  const busy = [];
  let openSlots = 0;
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      openSlots += 1;
      continue;
    }
    const owner = readOwner(dir);
    if (isStaleLock(dir, owner, maxHoldMs)) {
      openSlots += 1;
      continue;
    }
    busy.push({ dir, owner });
  }
  return { busy, openSlots };
}

/** Attempt to claim any free or stale slot and write `owner.json`. @param {AcquireSession} session */
function claimAnySlot(session) {
  for (const dir of session.dirs) {
    const result = tryClaimSlot(dir, session.maxHoldMs);
    if (!result.claimed) continue;
    session.slotDir = dir;
    session.phase = "holding";
    try {
      writeFileSync(
        join(dir, "owner.json"),
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          label: session.label,
          tier: session.tier,
          startedAt: Date.now(),
          token: session.token,
        }),
      );
      return dir;
    } catch (error) {
      session.phase = "waiting";
      session.slotDir = undefined;
      rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }
  return undefined;
}

/** @param {string} dir @param {string | undefined} token */
function releaseLock(dir, token) {
  const owner = readOwner(dir);
  // Do not delete a slot that was reclaimed by TTL and acquired by another PID/session.
  if (
    owner &&
    ((typeof owner.pid === "number" && owner.pid !== process.pid) ||
      (owner.token !== undefined &&
        token !== undefined &&
        owner.token !== token))
  ) {
    return;
  }
  rmSync(dir, { recursive: true, force: true });
}

/** @typedef {{ phase: "waiting" | "holding" | "done"; qDir: string; tierDir: string; dirs: string[]; label: string; tier: LockTier; maxWaitMs: number; maxHoldMs: number; slots: number; startedAt: number; token: string; ticketPath: string | undefined; ticketName: string | undefined; announced: boolean; lastPosition: number; lastLogAt: number; slotDir: string | undefined }} AcquireSession */

/** @param {AcquireSession} session @returns {() => void} */
function registerSessionSignals(session) {
  /** @param {NodeJS.Signals} signal */
  const onSignal = (signal) => {
    if (session.phase === "holding" && session.slotDir) {
      releaseLock(session.slotDir, session.token);
    }
    if (session.ticketPath) {
      removeTicket(session.ticketPath, session.qDir);
      session.ticketPath = undefined;
    }
    session.phase = "done";
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  const onSigInt = () => onSignal("SIGINT");
  const onSigTerm = () => onSignal("SIGTERM");
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);
  return () => {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  };
}

/** @param {AcquireSession} session */
function ensureTicket(session) {
  const created = enqueueTicket(session.qDir, session.label, session.tier);
  session.ticketPath = created.path;
  session.ticketName = created.name;
  return readAndPruneQueue(session.qDir);
}

/**
 * Run one FIFO acquisition step. Returns `"acquired"` when a slot was claimed, `"timeout"` on expiry, or `"wait"`.
 * @param {AcquireSession} session
 * @returns {"acquired" | "timeout" | "wait"}
 */
function stepAcquire(session) {
  const { dirs, qDir, tierDir, tier, maxWaitMs, maxHoldMs, slots } = session;
  let queue = readAndPruneQueue(qDir);
  let slotState = inspectSlots(dirs, maxHoldMs);

  // Fast path only when no waiters are queued ahead of us.
  if (!session.ticketPath) {
    if (queue.length === 0 && slotState.openSlots > 0) {
      if (claimAnySlot(session)) return "acquired";
      slotState = inspectSlots(dirs, maxHoldMs);
    }
    queue = ensureTicket(session);
  } else if (!touchTicket(session.ticketPath)) {
    queue = ensureTicket(session);
  }

  let myIndex = queue.findIndex((entry) => entry.name === session.ticketName);
  if (myIndex === -1) {
    queue = readAndPruneQueue(qDir);
    myIndex = queue.findIndex((entry) => entry.name === session.ticketName);
  }

  if (
    slotState.openSlots > 0 &&
    myIndex !== -1 &&
    myIndex < slotState.openSlots
  ) {
    if (claimAnySlot(session)) {
      removeTicket(session.ticketPath, qDir);
      session.ticketPath = undefined;
      return "acquired";
    }
    slotState = inspectSlots(dirs, maxHoldMs);
    queue = readAndPruneQueue(qDir);
    myIndex = queue.findIndex((entry) => entry.name === session.ticketName);
  }

  const queuePos = myIndex >= 0 ? myIndex + 1 : queue.length + 1;
  const queueLen = Math.max(queue.length, queuePos);
  const holders = formatBusySummary(slotState.busy, queue, session.ticketName);
  const capacity = formatCapacity(tier, slots);
  const waitedMs = Date.now() - session.startedAt;

  if (waitedMs >= maxWaitMs) {
    console.error(
      `check lock: [${tier}] timed out after ${formatWaitLimit(maxWaitMs)} at queue position ${queuePos}/${queueLen} (${capacity}; held by ${holders}) on ${tierDir}. If no check is running, remove that folder.`,
    );
    removeTicket(session.ticketPath, qDir);
    session.ticketPath = undefined;
    session.phase = "done";
    return "timeout";
  }

  if (!session.announced) {
    console.error(
      `check lock: [${tier}] waiting in FIFO queue (position ${queuePos}/${queueLen}) for ${holders}; ${capacity} on this machine (RRDPLAT-211, RRDPLAT-481, RRDPLAT-510).`,
    );
    session.announced = true;
    session.lastPosition = queuePos;
    session.lastLogAt = Date.now();
  } else if (
    queuePos !== session.lastPosition ||
    Date.now() - session.lastLogAt >= PROGRESS_LOG_INTERVAL_MS
  ) {
    console.error(
      `check lock: [${tier}] queue position ${queuePos}/${queueLen} (waited ${formatDuration(waitedMs)}); held by ${holders}; ${capacity}.`,
    );
    session.lastPosition = queuePos;
    session.lastLogAt = Date.now();
  }
  return "wait";
}

/** @param {string} label @param {ReturnType<typeof resolveLockConfig>} config @returns {AcquireSession} */
function createSession(label, config) {
  const tierDir = tierBasePath(config.baseDir, config.tier);
  return {
    phase: "waiting",
    qDir: queuePath(tierDir),
    tierDir,
    dirs: slotDirs(tierDir, config.slots),
    label,
    tier: config.tier,
    maxWaitMs: config.maxWaitMs,
    maxHoldMs: config.maxHoldMs,
    slots: config.slots,
    startedAt: Date.now(),
    token: randomBytes(8).toString("hex"),
    ticketPath: undefined,
    ticketName: undefined,
    announced: false,
    lastPosition: 0,
    lastLogAt: 0,
    slotDir: undefined,
  };
}

/** @param {LockOptions} options */
function resolveLockConfig(options) {
  const env = options.env ?? process.env;
  const tier = resolveLockTier(options.tier, env);
  const defaultHold =
    tier === "light" ? DEFAULT_LIGHT_MAX_HOLD_MS : DEFAULT_MAX_HOLD_MS;
  return {
    env,
    tier,
    baseDir: lockPath(env),
    maxWaitMs: resolvePositiveMs(
      options.maxWaitMs,
      env,
      "BPS_CHECK_LOCK_MAX_WAIT_MS",
      DEFAULT_MAX_WAIT_MS,
    ),
    maxHoldMs: resolvePositiveMs(
      options.maxHoldMs,
      env,
      "BPS_CHECK_LOCK_MAX_HOLD_MS",
      defaultHold,
    ),
    slots: resolveSlots(tier, options.slots, env),
  };
}

/** @param {NodeJS.ProcessEnv} env @param {LockTier} tier */
function isAlreadyHeld(env, tier) {
  if (env[HELD_ENV] === "1") return true;
  return tier === "light" && env[HELD_ENV] === "light";
}

/** @param {NodeJS.ProcessEnv} env @param {LockTier} tier @returns {NodeJS.ProcessEnv} */
function childHeldEnv(env, tier) {
  return { ...env, [HELD_ENV]: tier === "light" ? "light" : "1" };
}

/**
 * @param {string} label
 * @param {LockOptions} options
 * @returns {{ bypass: true; env: NodeJS.ProcessEnv } | { bypass: false; session: AcquireSession; unregister: () => void; heldEnv: NodeJS.ProcessEnv }}
 */
function prepareLock(label, options) {
  const config = resolveLockConfig(options);
  if (isAlreadyHeld(config.env, config.tier)) {
    return { bypass: true, env: config.env };
  }
  const session = createSession(label, config);
  const unregister = registerSessionSignals(session);
  return {
    bypass: false,
    session,
    unregister,
    heldEnv: childHeldEnv(config.env, config.tier),
  };
}

/** @param {AcquireSession} session @param {() => void} unregister */
function cleanupLock(session, unregister) {
  unregister();
  if (session.ticketPath) removeTicket(session.ticketPath, session.qDir);
  if (session.slotDir) releaseLock(session.slotDir, session.token);
  session.phase = "done";
}

/**
 * Run `body` while holding the machine-wide check lock; wait for another check to finish first.
 * @param {string} label what is waiting, shown to the other session's user (for example the repo path)
 * @param {(env: NodeJS.ProcessEnv) => number} body runs the check; gets the environment its children must use
 * @param {LockOptions} [options]
 * @returns {number} the body's exit status, or 1 when the lock was not free within maxWaitMs
 */
export function withCheckLock(label, body, options = {}) {
  const prep = prepareLock(label, options);
  if (prep.bypass) return body(prep.env);
  try {
    for (;;) {
      const step = stepAcquire(prep.session);
      if (step === "timeout") return 1;
      if (step === "acquired") break;
      sleep(WAIT_STEP_MS);
    }
    return body(prep.heldEnv);
  } finally {
    cleanupLock(prep.session, prep.unregister);
  }
}

/**
 * Async variant of {@link withCheckLock} for checks whose body returns a Promise.
 * @param {string} label what is waiting, shown to the other session's user
 * @param {(env: NodeJS.ProcessEnv) => Promise<number>} body
 * @param {LockOptions} [options]
 * @returns {Promise<number>}
 */
export async function withCheckLockAsync(label, body, options = {}) {
  const prep = prepareLock(label, options);
  if (prep.bypass) return body(prep.env);
  try {
    for (;;) {
      const step = stepAcquire(prep.session);
      if (step === "timeout") return 1;
      if (step === "acquired") break;
      await sleepAsync(WAIT_STEP_MS);
    }
    return await body(prep.heldEnv);
  } finally {
    cleanupLock(prep.session, prep.unregister);
  }
}

/**
 * Run an external command under the machine-wide check lock and below-normal priority (RRDPLAT-481, RRDPLAT-510).
 * @param {string} label
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string } & LockOptions} [options]
 * @returns {number}
 */
export function runLocked(label, command, args, options = {}) {
  const { cwd, ...lockOptions } = options;
  return withCheckLock(
    label,
    (env) => {
      lowerPriority(env);
      const result = spawnSync(command, args, { stdio: "inherit", cwd, env });
      if (result.error) {
        console.error(`${command}: ${result.error.message}`);
        return 1;
      }
      return result.status ?? 1;
    },
    lockOptions,
  );
}
