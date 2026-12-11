import { runScriptCommand } from "./package-manager.js";
import { capture } from "./run.js";

const GITHUB_ACTIONS_APP = 15368;
const LOOKUP_TIMEOUT_MS = 5000;
const GATE_INPUTS = [
  ".github/workflows",
  ".github/actions",
  ".husky",
  "scripts",
  ":(glob)**/package.json",
  ":(glob)**/package-lock.json",
  ":(glob)**/pnpm-lock.yaml",
  ":(glob)**/pnpm-workspace.yaml",
  ":(glob)**/.npmrc",
  ".nvmrc",
  ".node-version",
  ":(glob)**/tsconfig*.json",
  ":(glob)**/eslint.config.*",
  ":(glob)**/vite.config.*",
  ":(glob)**/vitest.config.*",
  ":(glob)**/cucumber.*",
  ":(glob)**/.prettier*",
  ":(glob)**/prettier.config.*",
  "buildproveship-guardrails.json",
];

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
 * A branch cannot grant itself the short path: the fetched main must opt in,
 * GitHub must enforce the named check.
 * The BuildProveShip app can select hosted enforcement on protected main.
 * Other consumers verify the rule through the GitHub API on each eligible push.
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
    const context = hooks["hosted-status-check"];
    const trustedQuickScript = scripts["check:push"];
    if (
      typeof context !== "string" ||
      !context.trim() ||
      typeof trustedQuickScript !== "string" ||
      !trustedQuickScript.trim()
    )
      return undefined;
    if (
      repository === "buildproveship/buildproveship" &&
      context === "ci / ci" &&
      hooks["push-policy"] === "hosted-merge-gate"
    ) {
      // Use the protected-main command even on a branch editing its npm script.
      return { command: "sh", args: ["-c", trustedQuickScript] };
    }
    if (trustedQuickScript !== quickScript) return undefined;

    // A PR changing its workflow or the inputs that select checks must still pass the local suite.
    const gateUnchanged = capture(
      "git",
      ["diff", "--quiet", "origin/main...HEAD", "--", ...GATE_INPUTS],
      { cwd: root },
    );
    if (gateUnchanged.status !== 0) return undefined;
    const response = capture(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        `repos/${repository}/rules/branches/main`,
      ],
      { cwd: root, timeout: LOOKUP_TIMEOUT_MS },
    );
    if (response.status !== 0) return undefined;
    /** @type {unknown} */
    const rules = JSON.parse(response.stdout);
    if (!Array.isArray(rules)) return undefined;
    const required = rules.some((rule) => {
      if (
        !isRecord(rule) ||
        rule["type"] !== "required_status_checks" ||
        rule["ruleset_source_type"] !== "Repository" ||
        rule["ruleset_source"] !== repository ||
        !isRecord(rule["parameters"])
      )
        return undefined;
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
    return required
      ? runScriptCommand(root, "check:push", { silent: true })
      : undefined;
  } catch {
    return undefined;
  }
}
