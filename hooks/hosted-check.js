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
 * GitHub must enforce the named GitHub Actions check on main, and workflow or
 * hook gate definitions must stay unchanged.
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

    // A PR changing its workflow or hook gate definitions must still pass the local suite.
    const gateUnchanged = capture(
      "git",
      ["diff", "--quiet", "origin/main...HEAD", "--", ...GATE_INPUTS],
      { cwd: root },
    );
    if (gateUnchanged.status !== 0) return undefined;

    if (!hasEnforcedHostedCheck(root, repository, context)) return undefined;

    return trustedQuickScript === quickScript
      ? runScriptCommand(root, "check:push", { silent: true })
      : { command: "sh", args: ["-c", trustedQuickScript] };
  } catch {
    return undefined;
  }
}
