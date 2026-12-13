// Workflow cost, reusable-caller, and PR gate guardrails (RRDPLAT-187, RRDPLAT-278, RRDPLAT-531).
import { posix } from "node:path";
import { parse as parseYaml } from "yaml";
import { isRecord, parseJsoncLoose } from "./dependency-rules.js";
import { matches } from "./shared.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const workflowGlob = ".github/workflows/*.{yml,yaml}";
const stepsRequiredBy = new Set(["copilot-setup-steps.yml"]);
const governanceWorkflows = "pamirascent/code-governance/.github/workflows/";
const packageStorePattern =
  /pnpm\/store|~\/\.npm|\/\.npm|\.cache\/pip|\.cache\/uv/;
const volatileCacheKeyPattern = /github\.sha|github\.run_id/;
const installCommandPattern = /\b(?:pnpm\s+install|npm\s+ci)\b/;

/**
 * @param {RepoFiles} repo
 * @returns {Record<string, unknown> | undefined}
 */
export function packageManifest(repo) {
  if (!repo.paths.includes("package.json")) return undefined;
  const parsed = parseJsoncLoose(repo.read("package.json"));
  return isRecord(parsed) ? parsed : undefined;
}

/**
 * @param {string} text
 * @returns {Record<string, unknown> | null}
 */
function parseWorkflowYaml(text) {
  try {
    const doc = parseYaml(text);
    return isRecord(doc) ? doc : null;
  } catch {
    return null;
  }
}

/**
 * Job-level keys of a workflow, read from the text (no YAML parser: guardrails ship with few dependencies).
 *
 * @param {string} text
 * @returns {{ job: string; key: string; value: string; line: number }[]}
 */
function jobKeys(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (start < 0) return [];
  /** @type {{ job: string; key: string; value: string; line: number }[]} */
  const keys = [];
  let jobIndent = -1;
  let keyIndent = -1;
  let job = "";
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.search(/\S/);
    if (indent === 0) break;
    if (jobIndent < 0) jobIndent = indent;
    const entry = /^([\w.-]+):\s*(.*)$/.exec(trimmed);
    if (!entry) continue;
    if (indent === jobIndent) {
      job = entry[1] ?? "";
      keyIndent = -1;
    } else if (keyIndent < 0 && indent > jobIndent) {
      keyIndent = indent;
    }
    if (indent === keyIndent) {
      keys.push({
        job,
        key: entry[1] ?? "",
        value: (entry[2] ?? "").replace(/\s+#.*$/, ""),
        line: i + 1,
      });
    }
  }
  return keys;
}

/**
 * Iterate non-empty, non-comment lines of a workflow with indentation metadata.
 *
 * @param {string} text
 * @returns {{ line: number; indent: number; trimmed: string; raw: string }[]}
 */
function significantLines(text) {
  const result = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    result.push({ line: i + 1, indent: raw.search(/\S/), trimmed, raw });
  }
  return result;
}

/** @param {string} text */
function isPullRequestWorkflow(text) {
  const doc = parseWorkflowYaml(text);
  if (doc) {
    const on = doc.on;
    if (typeof on === "string") return on === "pull_request";
    if (Array.isArray(on)) return on.includes("pull_request");
    if (isRecord(on)) {
      return Object.prototype.hasOwnProperty.call(on, "pull_request");
    }
    return false;
  }
  return /^on:\s*(?:\[[^\]]*\bpull_request\b[^\]]*\]|pull_request\b)/m.test(
    text,
  );
}

/**
 * RRDPLAT-187: Consumer workflow jobs should call reusable workflows in `pamirascent/code-governance/.github/workflows/`.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function thinWorkflows(repo) {
  const manifest = packageManifest(repo);
  if (manifest?.name === "@pamirascent/code-governance") return [];
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, workflowGlob))) {
    if (stepsRequiredBy.has(posix.basename(path))) continue;
    for (const { job, key, value, line } of jobKeys(repo.read(path))) {
      const ownSteps = key === "steps";
      const foreignUses =
        key === "uses" && !value.startsWith(governanceWorkflows);
      if (!ownSteps && !foreignUses) continue;
      findings.push({
        rule: "thin-workflows",
        path,
        line,
        severity: "warning",
        message: ownSteps
          ? `job "${job}" has its own steps: call a reusable workflow (uses: ${governanceWorkflows}<name>.yml@<version>) and keep only a thin caller; add an input to the reusable workflow for a real difference`
          : `job "${job}" calls "${value}": call a reusable workflow in ${governanceWorkflows}`,
        text: `${key}: ${value}`.trim(),
      });
    }
  }
  return findings;
}

/**
 * PR workflows must cancel superseded runs on new pushes so stale commits do not burn billed minutes.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function workflowMissingConcurrency(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, workflowGlob))) {
    const text = repo.read(path);
    if (!isPullRequestWorkflow(text)) continue;
    const hasCancel =
      /^\s*cancel-in-progress:\s*(?:true|\$\{\{[^}]*(?:pull_request|true)[^}]*\}\})/m.test(
        text,
      );
    if (/^\s*concurrency:\s*(?:#.*)?$/m.test(text) && hasCancel) continue;
    findings.push({
      rule: "workflow-missing-concurrency",
      path,
      line: 1,
      severity: "warning",
      message:
        "pull_request workflow lacks concurrency with cancel-in-progress: true (stale pushes waste billed minutes)",
      text: "pull_request",
    });
  }
  return findings;
}

/**
 * Cross-org `secrets: inherit` silently drops secrets when calling `pamirascent/code-governance`.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function workflowCrossOrgSecretsInherit(repo) {
  const manifest = packageManifest(repo);
  if (
    typeof manifest?.name === "string" &&
    manifest.name.startsWith("@pamirascent/")
  )
    return [];
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, workflowGlob))) {
    /** @type {Map<string, { uses?: string; secrets?: string; secretsLine?: number }>} */
    const byJob = new Map();
    for (const entry of jobKeys(repo.read(path))) {
      const current = byJob.get(entry.job) ?? {};
      if (entry.key === "uses") current.uses = entry.value;
      if (entry.key === "secrets") {
        current.secrets = entry.value;
        current.secretsLine = entry.line;
      }
      byJob.set(entry.job, current);
    }
    for (const [job, info] of byJob) {
      if (
        info.uses?.startsWith(governanceWorkflows) &&
        info.secrets === "inherit"
      ) {
        findings.push({
          rule: "workflow-cross-org-secrets-inherit",
          path,
          line: info.secretsLine ?? 0,
          severity: "warning",
          message: `job "${job}" uses secrets: inherit with cross-org workflow ${governanceWorkflows}; pass declared secrets by name`,
          text: "secrets: inherit",
        });
      }
    }
  }
  return findings;
}

/**
 * Package-manager store caches keyed on `github.sha` or `github.run_id` re-upload hundreds of MB on every commit.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function workflowCacheKeySha(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, workflowGlob))) {
    let inCacheStep = false;
    let stepIndent = -1;
    let inPathBlock = false;
    let pathBlockIndent = -1;
    let pathText = "";
    let keyText = "";
    let keyLine = 0;
    let keyLineText = "";

    const flush = () => {
      if (
        inCacheStep &&
        packageStorePattern.test(pathText) &&
        volatileCacheKeyPattern.test(keyText)
      ) {
        findings.push({
          rule: "workflow-cache-key-sha",
          path,
          line: keyLine,
          severity: "warning",
          message:
            "package-manager store cache key includes github.sha or github.run_id; key it on hashFiles() of the lockfile only",
          text: keyLineText,
        });
      }
      inCacheStep = false;
      inPathBlock = false;
      pathText = "";
      keyText = "";
      keyLine = 0;
      keyLineText = "";
    };

    for (const { line, indent, trimmed } of significantLines(repo.read(path))) {
      if (trimmed.startsWith("- ") && indent <= stepIndent) flush();
      if (indent === 0) flush();
      if (/^-\s+(?:id:|name:|uses:)/.test(trimmed)) {
        flush();
        stepIndent = indent;
      }
      if (/^(?:-\s+)?uses:\s*actions\/cache@/.test(trimmed)) {
        inCacheStep = true;
        if (stepIndent < 0) stepIndent = indent;
        continue;
      }
      if (!inCacheStep) continue;
      if (inPathBlock) {
        if (indent > pathBlockIndent) {
          pathText += `\n${trimmed}`;
          continue;
        }
        inPathBlock = false;
      }
      const pathMatch = /^path:\s*(.*)$/.exec(trimmed);
      if (pathMatch) {
        const val = pathMatch[1] ?? "";
        if (val === "|" || val === ">") {
          inPathBlock = true;
          pathBlockIndent = indent;
        } else {
          pathText += `\n${val}`;
        }
        continue;
      }
      const keyMatch = /^key:\s*(.*)$/.exec(trimmed);
      if (keyMatch) {
        keyText = keyMatch[1] ?? "";
        keyLine = line;
        keyLineText = trimmed;
      }
    }
    flush();
  }
  return findings;
}

/**
 * Hosted jobs running `pnpm install` or `npm ci` must enable lockfile-keyed store caching.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function workflowUncachedInstall(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, workflowGlob))) {
    const lines = significantLines(repo.read(path));
    const jobsLine = lines.find(
      (l) => l.indent === 0 && /^jobs:\s*(?:#.*)?$/.test(l.trimmed),
    );
    if (!jobsLine) continue;
    let jobIndent = -1;
    let jobName = "";
    /** @type {{ line: number; text: string }[]} */
    let jobLines = [];

    const flushJob = () => {
      if (!jobName || jobLines.length === 0) return;
      const joined = jobLines.map((l) => l.text).join("\n");
      const hasSteps = jobLines.some((l) =>
        /^\s+steps:\s*(?:#.*)?$/.test(l.text),
      );
      const selfHosted = /(?:runs-on:\s*.*(?:self-hosted|rr-local))/.test(
        joined,
      );
      if (!hasSteps || selfHosted) return;
      const installEntry = jobLines.find((l) =>
        installCommandPattern.test(l.text),
      );
      if (!installEntry) return;
      const hasSetupNodeCache =
        /^\s+cache:\s*(?!false\b|""\s*$|''\s*$)\S+/m.test(joined);
      const hasActionsCache =
        /actions\/cache@/.test(joined) && packageStorePattern.test(joined);
      if (!hasSetupNodeCache && !hasActionsCache) {
        findings.push({
          rule: "workflow-uncached-install",
          path,
          line: installEntry.line,
          severity: "warning",
          message: `job "${jobName}" installs dependencies without lockfile-keyed package-manager caching`,
          text: installEntry.text.trim(),
        });
      }
    };

    for (const entry of lines) {
      if (entry.line <= jobsLine.line) continue;
      if (entry.indent === 0) break;
      if (jobIndent < 0) jobIndent = entry.indent;
      if (entry.indent === jobIndent) {
        flushJob();
        jobName = entry.trimmed.replace(/:.*$/, "");
        jobLines = [];
      } else {
        jobLines.push({ line: entry.line, text: entry.raw });
      }
    }
    flushJob();
  }
  return findings;
}

const securityScanPattern =
  /security-scan|quality-scan\.yml|\b(?:gitleaks|trivy|semgrep|zizmor)-action\b|\bgitleaks\s+(?:git|detect|dir|protect|stdin)\b|\btrivy\s+(?:fs|filesystem|repo|repository|config|conf|image|sbom|rootfs|k8s|kubernetes|vm)\b|\bsemgrep\s+(?:scan|ci|--config\b|-c\b)|\bzizmor\s+(?!-+(?:version|help)\b|-[vVh]\b)\S/;
const guardrailsRunPattern =
  /buildproveship-guardrails|check:guardrails(?=\s|$)|guardrails\/cli\.js|\b(?:npm|pnpm)\s+(?:run\s+)?check(?=\s|$)|\bverify:local(?=\s|$)|pamirascent\/code-governance\/\.github\/workflows\//;

/**
 * Split a workflow `run:` script into individual non-comment, non-echo executable shell segments.
 *
 * @param {string} script
 * @returns {string[]}
 */
function executableShellCommands(script) {
  return script
    .split("\n")
    .map((line) => line.replace(/^\s+/, ""))
    .filter((line) => line && !line.startsWith("#"))
    .flatMap((line) => line.split(/&&|\|\||;|\|/))
    .map((seg) => seg.replace(/\s+#.*$/, "").trim())
    .filter((seg) => seg && !/^(?:echo|printf)\b/.test(seg));
}

/**
 * Extract `uses` references and executable `run` commands from parsed workflow jobs and steps.
 *
 * @param {string} text
 * @returns {string[]}
 */
function workflowExecutableEntries(text) {
  const doc = parseWorkflowYaml(text);
  if (!doc || !isRecord(doc.jobs)) return [];
  /** @type {string[]} */
  const entries = [];
  for (const job of Object.values(doc.jobs)) {
    if (!isRecord(job)) continue;
    if (typeof job.uses === "string") entries.push(job.uses);
    if (!Array.isArray(job.steps)) continue;
    for (const step of job.steps) {
      if (!isRecord(step)) continue;
      if (typeof step.uses === "string") entries.push(step.uses);
      if (typeof step.run === "string") {
        entries.push(...executableShellCommands(step.run));
      }
    }
  }
  return entries;
}

/**
 * RRDPLAT-278: Repos with `pull_request` workflows must run a PR security scan and guardrails check.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function prGateWorkflowChecks(repo) {
  const prWorkflows = repo.paths
    .filter((p) => matches(p, workflowGlob))
    .map((path) => ({
      path,
      text: repo.read(path),
      entries: workflowExecutableEntries(repo.read(path)),
    }))
    .filter(({ text }) => isPullRequestWorkflow(text));
  if (prWorkflows.length === 0) return [];

  /** @type {Finding[]} */
  const findings = [];
  const firstPrPath = prWorkflows[0]?.path ?? ".github/workflows/pr.yml";
  if (
    !prWorkflows.some(({ entries }) =>
      entries.some((entry) => securityScanPattern.test(entry)),
    )
  ) {
    findings.push({
      rule: "workflow-missing-security-scan",
      path: firstPrPath,
      line: 1,
      severity: "warning",
      message:
        "no pull_request workflow runs security-scan (gitleaks / trivy / semgrep / zizmor) or quality-scan.yml",
      text: "pull_request",
    });
  }
  if (
    repo.paths.includes("package.json") &&
    !prWorkflows.some(({ entries }) =>
      entries.some((entry) => guardrailsRunPattern.test(entry)),
    )
  ) {
    findings.push({
      rule: "workflow-missing-guardrails",
      path: firstPrPath,
      line: 1,
      severity: "warning",
      message:
        "no pull_request workflow runs buildproveship-guardrails / check:guardrails",
      text: "pull_request",
    });
  }
  return findings;
}

export const workflowRules = [
  thinWorkflows,
  workflowMissingConcurrency,
  workflowCrossOrgSecretsInherit,
  workflowCacheKeySha,
  workflowUncachedInstall,
  prGateWorkflowChecks,
];
