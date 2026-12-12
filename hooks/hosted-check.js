import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runScriptCommand } from "./package-manager.js";
import { capture } from "./run.js";

const GITHUB_ACTIONS_APP = 15368;
const LOOKUP_TIMEOUT_MS = 5000;
const GATE_INPUTS = [".github/workflows", ".github/actions", ".husky"];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {string} url */
function githubRepository(url) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?$/u.exec(
    url,
  )?.[1];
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
  if (rulesResponse.status !== 0) return false;
  if (
    hasRequiredRulesetCheck(
      JSON.parse(rulesResponse.stdout),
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
    JSON.parse(protectionResponse.stdout),
    context,
  );
}

/**
 * A branch cannot grant itself the short path: the fetched main must opt in,
 * GitHub must enforce the named GitHub Actions check on main, and (unless
 * `push-policy` is `"hosted-merge-gate"`, where required CI + CODEOWNERS +
 * Cloud CI escalation enforce gate integrity server-side) workflow or hook
 * gate definitions must stay unchanged.
 * @param {string} root
 * @param {string} remote
 * @param {string} url
 * @param {string | undefined} quickScript
 */
export function hostedPushCommand(root, remote, url, quickScript) {
  if (remote !== "origin") return undefined;
  const repository = githubRepository(url);
  if (!repository) return undefined;
  const trusted = capture("git", ["show", "origin/main:package.json"], {
    cwd: root,
  });
  if (trusted.status !== 0) return undefined;
  try {
    /** @type {unknown} */
    const pkg = JSON.parse(trusted.stdout);
    if (!isRecord(pkg)) return undefined;
    const hooks = pkg["buildproveship-hooks"];
    const scripts = pkg["scripts"];
    if (!isRecord(hooks) || !isRecord(scripts)) return undefined;
    const rawContext = hooks["hosted-status-check"];
    const trustedQuickScript = scripts["check:push"];
    if (
      typeof rawContext !== "string" ||
      !rawContext.trim() ||
      typeof trustedQuickScript !== "string" ||
      !trustedQuickScript.trim()
    )
      return undefined;
    const context = rawContext.trim();
    const pushPolicy = hooks["push-policy"];
    if (pushPolicy !== undefined && pushPolicy !== "hosted-merge-gate")
      return undefined;
    const isHostedMergeGate = pushPolicy === "hosted-merge-gate";
    if (!isHostedMergeGate && trustedQuickScript !== quickScript)
      return undefined;

    // Direct hosted-status-check repos without hosted-merge-gate still fall back to full local check on gate edits.
    // Hosted-merge-gate repos enforce workflow/hook integrity server-side via GitHub required checks,
    // scoped CODEOWNERS, and Cloud CI full-suite auto-escalation, keeping pre-push on Tier 1 check:push.
    if (!isHostedMergeGate) {
      const gateUnchanged = capture(
        "git",
        ["diff", "--quiet", "origin/main...HEAD", "--", ...GATE_INPUTS],
        { cwd: root },
      );
      if (gateUnchanged.status !== 0) return undefined;
    }

    if (!hasEnforcedHostedCheck(root, repository, context)) return undefined;

    return trustedQuickScript === quickScript
      ? runScriptCommand(root, "check:push", { silent: true })
      : { command: "sh", args: ["-c", trustedQuickScript] };
  } catch {
    return undefined;
  }
}

/**
 * Where pre-push records each commit that passed `npm run check` on this machine, one SHA per line. Repos without a
 * hosted merge gate require the PR head SHA here; `hosted-merge-gate` repos use green Cloud CI (`ci / ci`) on the PR
 * head SHA instead (RRDPLAT-530). `BPS_PREPUSH_PASSED_FILE` overrides the path (tests).
 * @returns {string}
 */
export function passedRecordPath() {
  return (
    process.env["BPS_PREPUSH_PASSED_FILE"] ??
    join(homedir(), ".cache", "bps-prepush-passed")
  );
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
 * Read the trusted `package.json` from `origin/main` when that ref exists (so a PR branch cannot grant itself
 * `hosted-merge-gate`), falling back to the local working tree only when `origin/main` does not exist.
 * @param {string} root
 * @returns {unknown}
 */
function readMergePolicyManifest(root) {
  const hasOriginMain =
    capture("git", ["rev-parse", "--verify", "--quiet", "origin/main"], {
      cwd: root,
    }).status === 0;
  if (hasOriginMain) {
    const trusted = capture("git", ["show", "origin/main:package.json"], {
      cwd: root,
    });
    if (trusted.status !== 0) return undefined;
    try {
      return JSON.parse(trusted.stdout);
    } catch {
      return undefined;
    }
  }
  const localPath = join(root, "package.json");
  if (!existsSync(localPath)) return undefined;
  try {
    return JSON.parse(readFileSync(localPath, "utf8"));
  } catch {
    return undefined;
  }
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
  const pkg = readMergePolicyManifest(root);
  const hooks = isRecord(pkg) ? pkg["buildproveship-hooks"] : undefined;
  const pushPolicy = isRecord(hooks) ? hooks["push-policy"] : undefined;
  const rawContext = isRecord(hooks) ? hooks["hosted-status-check"] : undefined;

  if (
    pushPolicy === "hosted-merge-gate" &&
    typeof rawContext === "string" &&
    rawContext.trim()
  ) {
    const context = rawContext.trim();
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
