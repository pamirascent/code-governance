import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { capture } from "./run.js";

const GITHUB_ACTIONS_APP = 15368;
const LOOKUP_TIMEOUT_MS = 5000;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {string} url */
function githubRepository(url) {
  const raw = url.startsWith("git@github.com:")
    ? "ssh://git@github.com/" + url.slice("git@github.com:".length)
    : url;
  if (/[\\\s]/u.test(raw)) return undefined;
  try {
    const remote = new URL(raw);
    if (
      remote.host !== "github.com" ||
      remote.search ||
      remote.hash ||
      !(
        remote.protocol === "https:" ||
        (remote.protocol === "ssh:" &&
          remote.username === "git" &&
          !remote.password)
      ) ||
      !raw.endsWith(remote.pathname) ||
      raw.slice(0, -remote.pathname.length).split("/").length !== 3
    )
      return undefined;
    const slug = remote.pathname.slice(1).replace(/\.git$/u, "");
    return slug.split("/").length === 2 &&
      slug
        .split("/")
        .every(
          (part) => /^[\w.-]+$/u.test(part) && part !== "." && part !== "..",
        )
      ? slug
      : undefined;
  } catch {
    return undefined;
  }
}

/** @param {string} stdout @returns {unknown} */
function parseResponse(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} rules
 * @param {string} repository
 * @param {string} context
 */
function hasRequiredRulesetCheck(rules, repository, context) {
  if (!Array.isArray(rules)) return false;
  const normalizedRepo = repository.toLowerCase();
  const normalizedOwner = normalizedRepo.split("/")[0] ?? "";
  return rules.some((rule) => {
    if (
      !isRecord(rule) ||
      rule["type"] !== "required_status_checks" ||
      typeof rule["ruleset_source"] !== "string" ||
      !isRecord(rule["parameters"])
    )
      return false;
    const source = rule["ruleset_source"].toLowerCase();
    const fromRepo =
      rule["ruleset_source_type"] === "Repository" && source === normalizedRepo;
    const fromOrg =
      rule["ruleset_source_type"] === "Organization" &&
      source === normalizedOwner;
    if (!fromRepo && !fromOrg) return false;
    const checks = rule["parameters"]["required_status_checks"];
    return (
      Array.isArray(checks) &&
      checks.some(
        (check) =>
          isRecord(check) &&
          check["context"] === context &&
          check["integration_id"] === GITHUB_ACTIONS_APP,
      )
    );
  });
}

/**
 * @param {unknown} protection
 * @param {string} context
 */
function hasRequiredBranchProtectionCheck(protection, context) {
  if (!isRecord(protection)) return false;
  const checks = protection["checks"];
  return (
    Array.isArray(checks) &&
    checks.some(
      (check) =>
        isRecord(check) &&
        check["context"] === context &&
        check["app_id"] === GITHUB_ACTIONS_APP,
    )
  );
}

/**
 * @param {string} root
 * @param {string} repository
 * @param {string} context
 */
function hasEnforcedHostedCheck(root, repository, context) {
  const rulesResponse = capture(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      `repos/${repository}/rules/branches/main`,
    ],
    { cwd: root, timeout: LOOKUP_TIMEOUT_MS },
  );
  if (
    rulesResponse.status === 0 &&
    hasRequiredRulesetCheck(
      parseResponse(rulesResponse.stdout),
      repository,
      context,
    )
  )
    return true;

  const protectionResponse = capture(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      `repos/${repository}/branches/main/protection/required_status_checks`,
    ],
    { cwd: root, timeout: LOOKUP_TIMEOUT_MS },
  );
  if (protectionResponse.status !== 0) return false;
  return hasRequiredBranchProtectionCheck(
    parseResponse(protectionResponse.stdout),
    context,
  );
}

/**
 * Where pre-push records each commit that passed `npm run check` on this machine, one SHA per line. Repos without a
 * hosted merge gate require the PR head SHA here; `hosted-merge-gate` repos use green Cloud CI (`ci / ci`) on the PR
 * head SHA instead (RRDPLAT-530). `BPS_PREPUSH_PASSED_FILE` overrides the path (tests).
 * @returns {string}
 */
function passedRecordPath() {
  return (
    process.env["BPS_PREPUSH_PASSED_FILE"] ??
    join(homedir(), ".cache", "bps-prepush-passed")
  );
}

/**
 * Record a commit SHA that passed full local verification (`buildproveship-hooks verify`).
 * @param {string} sha
 */
export function recordPassed(sha) {
  const file = passedRecordPath();
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${sha}\n`);
}

/**
 * True when GitHub Actions (`app.id === 15368`) has a completed `success` check run named `context` on `sha`.
 * @param {string} root
 * @param {string} repository
 * @param {string} sha
 * @param {string} context
 */
export function hasPassedHostedCheck(root, repository, sha, context) {
  const response = capture(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      `repos/${repository}/commits/${sha}/check-runs`,
    ],
    { cwd: root, timeout: LOOKUP_TIMEOUT_MS },
  );
  if (response.status !== 0) return false;
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(response.stdout);
    if (!isRecord(parsed) || !Array.isArray(parsed["check_runs"])) return false;
    return parsed["check_runs"].some(
      (run) =>
        isRecord(run) &&
        run["name"] === context &&
        run["status"] === "completed" &&
        run["conclusion"] === "success" &&
        isRecord(run["app"]) &&
        run["app"]["id"] === GITHUB_ACTIONS_APP,
    );
  } catch {
    return false;
  }
}

/**
 * @param {string} path
 * @returns {Record<string, unknown> | undefined}
 */
function readJsonObject(path) {
  if (!existsSync(path)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {Record<string, unknown> | undefined} pkg
 * @returns {{ explicitNonHosted: boolean; context?: string }}
 */
function readHostedPolicyFromManifest(pkg) {
  const hooks = isRecord(pkg) ? pkg["buildproveship-hooks"] : undefined;
  if (!isRecord(hooks)) return { explicitNonHosted: false };
  const pushPolicy = hooks["push-policy"];
  if (pushPolicy !== "hosted-merge-gate") {
    return { explicitNonHosted: pushPolicy !== undefined };
  }
  const rawContext = hooks["hosted-status-check"];
  if (typeof rawContext === "string" && rawContext.trim()) {
    return { explicitNonHosted: false, context: rawContext.trim() };
  }
  return { explicitNonHosted: false };
}

/**
 * Read the trusted `package.json` from `origin/main` when that ref exists (so a PR branch cannot override an
 * existing base policy). When `origin/main` defines no hosted policy yet, a PR branch opting into
 * `hosted-merge-gate` is still safe to inspect because `verifyMergeProof()` and `isHostedMergeGate()` separately
 * require GitHub's live branch protection / ruleset API on `main` to enforce that exact GitHub Actions check.
 * @param {string} root
 * @returns {string | undefined}
 */
function resolveHostedContext(root) {
  const hasOriginMain =
    capture("git", ["rev-parse", "--verify", "--quiet", "origin/main"], {
      cwd: root,
    }).status === 0;
  if (hasOriginMain) {
    const trusted = capture("git", ["show", "origin/main:package.json"], {
      cwd: root,
    });
    if (trusted.status === 0) {
      try {
        const parsed = JSON.parse(trusted.stdout);
        const basePolicy = readHostedPolicyFromManifest(
          isRecord(parsed) ? parsed : undefined,
        );
        if (basePolicy.explicitNonHosted) return undefined;
        if (basePolicy.context) return basePolicy.context;
      } catch {
        // Fall through to local manifest check below.
      }
    }
  }
  const localPolicy = readHostedPolicyFromManifest(
    readJsonObject(join(root, "package.json")),
  );
  return localPolicy.explicitNonHosted ? undefined : localPolicy.context;
}

/**
 * True when this repo configures `hosted-merge-gate` AND GitHub currently enforces the configured GitHub Actions
 * check on `main` for the actual push destination (`pushUrl` or `pushRemote`). Keeps local `check` active if the
 * rule is disabled or when pushing to another remote.
 * @param {string} root
 * @param {string} [pushRemote]
 * @param {string} [pushUrl]
 * @returns {boolean}
 */
export function isHostedMergeGate(root, pushRemote = "", pushUrl = "") {
  const context = resolveHostedContext(root);
  if (!context) return false;
  const url =
    pushUrl.trim() ||
    capture("git", ["remote", "get-url", pushRemote || "origin"], {
      cwd: root,
    }).stdout.trim();
  const repository = githubRepository(url);
  return repository ? hasEnforcedHostedCheck(root, repository, context) : false;
}

/**
 * Verify merge readiness for `sha`:
 * - On `hosted-merge-gate` repos with an enforced required GitHub Actions check on `main`, green Cloud CI (`ci / ci`)
 *   on `sha` is authoritative merge proof without requiring `~/.cache/bps-prepush-passed` (RRDPLAT-530).
 * - On local-only repos, `sha` must appear in `passedRecordPath()`.
 * @param {string} root
 * @param {string} sha
 * @param {{ url?: string }} [options]
 * @returns {{ ok: true; mode: "hosted"; context: string; sha: string } | { ok: true; mode: "local"; sha: string } | { ok: false; mode: "hosted" | "local"; context?: string; sha: string; reason: string }}
 */
export function verifyMergeProof(root, sha, options = {}) {
  const context = resolveHostedContext(root);
  if (context) {
    const url =
      options.url ??
      capture("git", ["remote", "get-url", "origin"], {
        cwd: root,
      }).stdout.trim();
    const repository = githubRepository(url);
    if (!repository) {
      return {
        ok: false,
        mode: "hosted",
        context,
        sha,
        reason: "origin is not a GitHub repository",
      };
    }
    if (!hasEnforcedHostedCheck(root, repository, context)) {
      return {
        ok: false,
        mode: "hosted",
        context,
        sha,
        reason: `required GitHub Actions check "${context}" is not enforced on ${repository} main`,
      };
    }
    if (!hasPassedHostedCheck(root, repository, sha, context)) {
      return {
        ok: false,
        mode: "hosted",
        context,
        sha,
        reason: `GitHub Actions check "${context}" has not passed on ${sha}`,
      };
    }
    return { ok: true, mode: "hosted", context, sha };
  }

  const file = passedRecordPath();
  if (
    existsSync(file) &&
    readFileSync(file, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .includes(sha)
  ) {
    return { ok: true, mode: "local", sha };
  }
  return {
    ok: false,
    mode: "local",
    sha,
    reason: `commit ${sha} is not recorded in ${file}`,
  };
}
