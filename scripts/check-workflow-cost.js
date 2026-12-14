// Fails on GitHub Actions patterns that burn paid minutes (RRDPLAT-114). The org cap is US$10/month, so a workflow
// that runs often, runs long or runs on a multiplied runner must be moved to the self-hosted `rr-local` runner or
// removed. Used by `npm run check:workflow-cost` and by consumers through `buildproveship-hooks`-style scripts.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";

/** Hosted runner labels billed at a multiplier or on larger machines. */
const COSTLY_RUNNER = /macos|windows|larger|xlarge|\d+-?core|-arm/i;

/** Hosted runner labels approved despite matching COSTLY_RUNNER, each with the reason. Exact labels only. */
export const approvedHostedRunners = /** @type {Record<string, string>} */ ({
  "ubuntu-24.04-arm":
    "standard 2-vCPU Arm runner, billed below x64 Linux; default for deploy and publish jobs (owner, 1 Dec 2026)",
});

/** @param {unknown} value @returns {string[]} */
function labels(value) {
  if (Array.isArray(value)) return value.flatMap(labels);
  return typeof value === "string" ? [value] : [];
}

/** Workflows allowed a `schedule` trigger, each with the reason (owner rule, 30 Nov 2026 & RRDPLAT-530). */
export const scheduleAllowlist = /** @type {Record<string, string>} */ ({
  "autonomous-evolution.yml":
    "weekly bounded metadata and signal scan only, no E2E or build (RRDPLAT-612)",
  "secret-expiry.yml":
    "weekly, free: opens an issue for secrets due for rotation",
  "infra-drift.yml":
    "weekly, free: compares the live CI runner Lambda with variables.tf",
  "e2e-release-gate.yml":
    "nightly Tier 3 release gate against main to catch cross-module E2E drift (RRDPLAT-530)",
});

const dailyScheduleAllowlist = new Set(["e2e-release-gate.yml"]);

/**
 * True when an E2E workflow's push trigger is restricted strictly to release tags and/or `release/*` branches.
 * @param {unknown} pushConfig
 */
function isReleaseOnlyPush(pushConfig) {
  if (!pushConfig || typeof pushConfig !== "object") return false;
  const record = /** @type {Record<string, unknown>} */ (pushConfig);
  const branches = Array.isArray(record.branches) ? record.branches : [];
  const tags = Array.isArray(record.tags) ? record.tags : [];
  if (branches.length === 0 && tags.length === 0) return false;
  return branches.every(
    (branch) => typeof branch === "string" && branch.startsWith("release/"),
  );
}

/**
 * True when the cron fires more than once a week (day-of-month and day-of-week both wildcards).
 * @param {string} cron
 */
function moreOftenThanWeekly(cron) {
  const [, , dayOfMonth, month, dayOfWeek] = cron.trim().split(/\s+/);
  return dayOfMonth === "*" && month === "*" && dayOfWeek === "*";
}

const PACKAGE_STORE_PATH =
  /pnpm\/store|~\/\.npm|\/\.npm|\.cache\/pip|\.cache\/uv/;
const VOLATILE_CACHE_KEY = /github\.sha|github\.run_id/;

/** @param {unknown} concurrency */
function cancelsPullRequests(concurrency) {
  if (!concurrency || typeof concurrency !== "object") return false;
  const record = /** @type {Record<string, unknown>} */ (concurrency);
  const cancel = record["cancel-in-progress"];
  if (cancel === true) return true;
  return typeof cancel === "string" && /pull_request|true/.test(cancel);
}

/**
 * @param {string} file label used in messages
 * @param {string} text workflow YAML
 * @returns {string[]} one message per problem
 */
export function findCostProblems(file, text) {
  /** @type {Record<string, any>} */
  const wf = parse(text) ?? {};
  const problems = [];
  const on = wf.on ?? wf.true ?? {};
  const events = typeof on === "string" ? [on] : Object.keys(on);
  if (events.includes("push") && !on.push?.branches && !on.push?.tags) {
    problems.push(`${file}: push trigger needs a branches or tags filter`);
  }
  if (events.includes("push") && events.includes("pull_request")) {
    problems.push(
      `${file}: push and pull_request both run the checks; main needs an up-to-date branch, so drop push`,
    );
  }
  if (events.includes("pull_request") && !cancelsPullRequests(wf.concurrency)) {
    problems.push(
      `${file}: pull_request workflow needs concurrency with cancel-in-progress: true`,
    );
  }
  // Owner rule (30 Nov 2026): E2E runs only by hand, during testing cycles and for E2E tickets. A schedule needs an
  // entry here with its reason, so a new cron is a visible decision, never a default.
  const allowedSchedules = scheduleAllowlist[basename(file)];
  if (on.schedule && !allowedSchedules) {
    problems.push(
      `${file}: schedule triggers are not allowed (E2E runs only by hand, during testing cycles and for E2E tickets); add the file to scheduleAllowlist with a reason if it is not E2E and costs nothing`,
    );
  }
  for (const item of on.schedule ?? []) {
    if (
      allowedSchedules &&
      !dailyScheduleAllowlist.has(basename(file)) &&
      moreOftenThanWeekly(String(item.cron))
    ) {
      problems.push(
        `${file}: schedule "${item.cron}" runs more than weekly; use a weekly cron or the self-hosted runner`,
      );
    }
  }
  const text2 = JSON.stringify(wf);
  const isE2e =
    /e2e/i.test(String(wf.name ?? "")) ||
    /reusable-nightly\.yml|check:full|playwright test|cucumber/.test(text2);
  const isReleasePush =
    events.includes("push") &&
    !events.includes("pull_request") &&
    isReleaseOnlyPush(on.push);
  if (
    isE2e &&
    (events.includes("pull_request") ||
      (events.includes("push") && !isReleasePush))
  ) {
    problems.push(
      `${file}: an E2E workflow must not run on push or pull_request (E2E runs only by hand, during testing cycles and for E2E tickets)`,
    );
  }
  const prTypes = Array.isArray(on.pull_request?.types)
    ? on.pull_request.types
    : null;
  for (const [name, job] of Object.entries(wf.jobs ?? {})) {
    if (!job || typeof job !== "object") continue;
    if (
      typeof job.uses === "string" &&
      job.uses.startsWith("pamirascent/code-governance/") &&
      job.secrets === "inherit"
    ) {
      problems.push(
        `${file}: job ${name} passes secrets: inherit to a cross-org workflow; pass declared secrets by name`,
      );
    }
    if (job.uses) continue;
    const runsOn = labels(job["runs-on"]);
    const selfHosted =
      runsOn.includes("self-hosted") || runsOn.includes("rr-local");
    const skipsDrafts = /\bdraft\b/.test(String(job.if ?? ""));
    if (events.includes("pull_request") && !selfHosted && !skipsDrafts) {
      problems.push(
        `${file}: job ${name} runs hosted on pull_request but does not skip drafts`,
      );
    }
    if (
      events.includes("pull_request") &&
      skipsDrafts &&
      prTypes &&
      !prTypes.includes("ready_for_review")
    ) {
      problems.push(
        `${file}: pull_request types omits ready_for_review while job ${name} skips drafts`,
      );
    }
    if (
      !selfHosted &&
      runsOn.some(
        (l) =>
          COSTLY_RUNNER.test(l) && !Object.hasOwn(approvedHostedRunners, l),
      )
    ) {
      problems.push(
        `${file}: job ${name} uses a costly hosted runner (${runsOn.join(", ")})`,
      );
    }
    // A reusable workflow may take the timeout as an input, as long as the input is a number with a numeric default.
    const timeoutInput = wf.on?.workflow_call?.inputs?.["timeout-minutes"];
    const fromInput =
      job["timeout-minutes"] === "${{ inputs.timeout-minutes }}" &&
      typeof timeoutInput?.default === "number";
    if (typeof job["timeout-minutes"] !== "number" && !fromInput) {
      problems.push(`${file}: job ${name} needs timeout-minutes`);
    }
    const steps = Array.isArray(job.steps) ? job.steps : [];
    let hasStoreCache = false;
    let runsInstall = false;
    for (const step of steps) {
      if (!step || typeof step !== "object") continue;
      const uses = String(step.uses ?? "");
      const withCfg =
        step.with && typeof step.with === "object" ? step.with : {};
      if (uses.startsWith("actions/cache@")) {
        const cachePath = String(withCfg.path ?? "");
        const cacheKey = String(withCfg.key ?? "");
        if (PACKAGE_STORE_PATH.test(cachePath)) {
          hasStoreCache = true;
          if (VOLATILE_CACHE_KEY.test(cacheKey)) {
            problems.push(
              `${file}: job ${name} caches a package store with a per-commit/per-run key (${cacheKey}); key it on the lockfile only`,
            );
          }
        }
      }
      if (
        uses.startsWith("actions/setup-node@") &&
        typeof withCfg.cache === "string" &&
        withCfg.cache.length > 0
      ) {
        hasStoreCache = true;
      }
      if (
        typeof step.run === "string" &&
        /\b(?:pnpm\s+install|npm\s+ci)\b/.test(step.run)
      ) {
        runsInstall = true;
      }
    }
    if (!selfHosted && runsInstall && !hasStoreCache) {
      problems.push(
        `${file}: job ${name} runs pnpm install or npm ci without package-manager caching`,
      );
    }
  }
  return problems;
}

/** @param {string} dir workflows directory */
export function checkDirectory(dir) {
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => findCostProblems(f, readFileSync(join(dir, f), "utf8")));
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const problems = checkDirectory(positionals[0] ?? ".github/workflows");
  for (const p of problems) console.error(p);
  process.exit(problems.length === 0 ? 0 : 1);
}
