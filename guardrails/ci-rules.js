// Guardrails that keep CI cheap (RRDPLAT-169, RRDPLAT-173): one shared TypeScript base, one lint program, and every
// check run exactly once per pull request. Each is a pure function of the repo's files, like the rules in rules.js.
import { parse as parseJsonc } from "jsonc-parser";
import { posix } from "node:path";
import { matches } from "./rules.js";
import { lineLocator } from "./syntax.js";

/** @typedef {import("./rules.js").Finding} Finding */
/** @typedef {import("./rules.js").RepoFiles} RepoFiles */

const sharedBase = "@pamirascent/code-governance/";
/** The strictness options the shared base sets; a tsconfig that restates several is a copy of the base. */
const sharedBaseOptions = [
  "strict",
  "noUnusedLocals",
  "noUnusedParameters",
  "noImplicitReturns",
  "noImplicitOverride",
  "noFallthroughCasesInSwitch",
  "useUnknownInCatchVariables",
  "forceConsistentCasingInFileNames",
  "esModuleInterop",
  "isolatedModules",
  "skipLibCheck",
];
const copyThreshold = 3;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} text */
function readJsonc(text) {
  return /** @type {unknown} */ (
    parseJsonc(text, [], { allowTrailingComma: true })
  );
}

/**
 * The first `extends` entry of a tsconfig that is not a relative file, or undefined when the chain ends in a local
 * file that has none (so it started a base of its own).
 *
 * @param {RepoFiles} repo
 * @param {string} path
 * @param {Set<string>} [seen]
 * @returns {string | undefined}
 */
function chainRoot(repo, path, seen = new Set()) {
  if (seen.has(path) || !repo.paths.includes(path)) return undefined;
  seen.add(path);
  const config = readJsonc(repo.read(path));
  const extend = isRecord(config) ? config.extends : undefined;
  const first = Array.isArray(extend) ? extend[0] : extend;
  if (typeof first !== "string") return undefined;
  if (!first.startsWith(".")) return first;
  const target = posix.normalize(posix.join(posix.dirname(path), first));
  return chainRoot(
    repo,
    target.endsWith(".json") ? target : `${target}.json`,
    seen,
  );
}

/**
 * RRDPLAT-169: every tsconfig reaches `@pamirascent/code-governance/tsconfig.json` through its `extends` chain; a repo that
 * keeps its own copy of the strict base drifts from the shared one.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function tsconfigCopiesBase(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/tsconfig*.json"),
  )) {
    const config = readJsonc(repo.read(path));
    if (!isRecord(config)) continue;
    const options = config.compilerOptions;
    if (!isRecord(options)) continue;
    const root = chainRoot(repo, path);
    const restated = sharedBaseOptions.filter((option) =>
      Object.hasOwn(options, option),
    );
    if (root?.startsWith(sharedBase) && restated.length < copyThreshold)
      continue;
    const why = root?.startsWith(sharedBase)
      ? `restates ${String(restated.length)} options the shared base already sets (${restated.join(", ")})`
      : "does not extend @pamirascent/code-governance/tsconfig.json";
    findings.push({
      rule: "tsconfig-copies-base",
      path,
      line: 0,
      message: `${why}: extend "${sharedBase}tsconfig.json" (directly or through a local tsconfig) and set only what differs`,
      text: path,
    });
  }
  return findings;
}

/**
 * RRDPLAT-169: typescript-eslint builds one TypeScript program per `project` entry, and every program stays in memory
 * (lint peaked at 5.7 GB with five). One project, or the project service, builds the files once.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function eslintManyProjects(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "eslint.config.*"))) {
    const text = repo.read(path);
    const list = /\bproject\s*:\s*\[([^\]]*)\]/s.exec(text);
    const entries = list?.[1]?.match(/["'`][^"'`]+["'`]/g) ?? [];
    if (!list || entries.length < 2) continue;
    const line = lineLocator(text)(list.index);
    findings.push({
      rule: "eslint-many-projects",
      path,
      line,
      message: `${String(entries.length)} TypeScript projects are built for lint: merge them into one tsconfig (or use the project service) so the files are built once`,
      text: list[0],
    });
  }
  return findings;
}

/**
 * RRDPLAT-173: a script that lists the same `npm run` step twice runs that check twice in one run.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function checkRunsTwice(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const manifest = readJsonc(repo.read(path));
    const scripts =
      isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {};
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value !== "string") continue;
      const steps = value.split("&&").map((step) => step.trim());
      const repeated = steps.find(
        (step, i) =>
          /^(?:npm|pnpm) run \S+$/.test(step) && steps.indexOf(step) !== i,
      );
      if (!repeated) continue;
      findings.push({
        rule: "check-runs-twice",
        path,
        line: 0,
        message: `script "${name}" runs "${repeated}" more than once: each check must run exactly once`,
        text: repeated,
      });
    }
  }
  return findings;
}

/**
 * 30 Nov 2026: a bare label lookup for Password also matches "Confirm password" and similar fields, so Playwright's strict
 * mode fails on the second match. The labels that collide are Password, Email and Name; pass `{ exact: true }`.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function bareGetByLabel(repo) {
  /** @type {Finding[]} */
  const findings = [];
  const bare = /\bgetByLabel\(\s*(["'`])(Password|Email|Name)\1\s*\)/;
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"),
  )) {
    repo
      .read(path)
      .split("\n")
      .forEach((text, i) => {
        if (!bare.test(text)) return;
        findings.push({
          rule: "bare-get-by-label",
          path,
          line: i + 1,
          message:
            'getByLabel with "Password", "Email" or "Name" matches longer labels too and fails in strict mode: pass { exact: true }',
          text: text.trim(),
        });
      });
  }
  return findings;
}

/**
 * True when a script runs `node --test` over several files: a glob, a directory or no file at all. A single named
 * file has nothing to run in parallel.
 *
 * @param {string} script
 * @returns {boolean}
 */
function runsManyTestFiles(script) {
  return script.split(/&&|\|\||;|\|/).some((part) => {
    const words = part.trim().split(/\s+/);
    const at = words.findIndex((w) => w === "node");
    if (at < 0 || !words.includes("--test")) return false;
    const args = words
      .slice(words.indexOf("--test") + 1)
      .filter((w) => !w.startsWith("-"));
    return (
      args.length === 0 ||
      args.some((w) => /[*]/.test(w) || !/\.[cm]?[jt]sx?$/.test(w))
    );
  });
}

/**
 * 30 Nov 2026: `node --test` runs one file at a time by default, which on a 2-vCPU runner serialises the suite.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function slowCiSettings(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const manifest = readJsonc(repo.read(path));
    const scripts =
      isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {};
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value !== "string") continue;
      if (runsManyTestFiles(value) && !value.includes("--test-concurrency")) {
        findings.push({
          rule: "test-concurrency",
          path,
          line: 0,
          message: `script "${name}" runs node --test without --test-concurrency (the default is 1 file at a time on a 2-vCPU runner)`,
          text: value,
        });
      }
    }
  }
  return findings;
}

/**
 * 30 Nov 2026 (RRDPLAT-179): `git diff origin/main HEAD` and `git diff origin/main..HEAD` compare the two tips, so every
 * commit main gained after the branch was cut counts as the pull request's change; on a busy main most pull requests
 * then ran all 665 test files. Diff from the merge base: `git diff origin/main...HEAD` (three dots). `git log A..B` is
 * not affected and is not flagged.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function diffWithoutMergeBase(repo) {
  /** @type {Finding[]} */
  const findings = [];
  const diff = /\bgit\s+diff\b|["'`]diff["'`]/;
  const twoDots = /(?<!\.)\.\.(?!\.)["'`]?HEAD\b/;
  const twoRefs =
    /(?:\bmain\b|\$\{?\w*base\w*\}?|\bbase\b)["'`]?\s*,?\s+["'`]?HEAD\b/i;
  const comment = /^\s*(?:\/\/|\*|\/\*|#)/;
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/*.{sh,bash,ts,mts,cts,js,mjs,cjs,yml,yaml}"),
  )) {
    repo
      .read(path)
      .split("\n")
      .forEach((text, i) => {
        if (comment.test(text) || !diff.test(text)) return;
        if (!twoDots.test(text) && !twoRefs.test(text)) return;
        findings.push({
          rule: "diff-without-merge-base",
          path,
          line: i + 1,
          message:
            "this diff compares main's tip with HEAD, so main's newer commits count as this branch's changes: use main...HEAD (three dots, the merge base)",
          text: text.trim(),
        });
      });
  }
  return findings;
}

/** Workflow files that GitHub itself requires to have steps. */
const stepsRequiredBy = new Set(["copilot-setup-steps.yml"]);
const governanceWorkflows = "pamirascent/code-governance/.github/workflows/";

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
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.search(/\S/);
    if (indent === 0) break;
    if (jobIndent < 0) jobIndent = indent;
    const entry = /^([\w.-]+):\s*(.*)$/.exec(raw.trim());
    if (!entry) continue;
    if (indent === jobIndent) {
      job = entry[1] ?? "";
      keyIndent = -1;
    } else if (keyIndent < 0 && indent > jobIndent) {
      keyIndent = indent;
    }
    if (indent === keyIndent)
      keys.push({
        job,
        key: entry[1] ?? "",
        value: (entry[2] ?? "").replace(/\s+#.*$/, ""),
        line: i + 1,
      });
  }
  return keys;
}

/**
 * 1 Dec 2026 (owner, RRDPLAT-187): "all repos should use the governance reusable workflow, instead maintaining repo
 * level". A consumer's workflow job calls `pamirascent/code-governance/.github/workflows/<name>.yml@<version>` and has no
 * `steps:` of its own. Allowed: this repo (it owns the reusable workflows) and `copilot-setup-steps.yml`, which GitHub
 * requires to have steps. Warn-only in its first release (14.2.0): consumers still have workflows with steps.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function thinWorkflows(repo) {
  const manifest = repo.paths.includes("package.json")
    ? readJsonc(repo.read("package.json"))
    : undefined;
  if (isRecord(manifest) && manifest.name === "@pamirascent/code-governance")
    return [];
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) =>
    matches(p, ".github/workflows/*.{yml,yaml}"),
  )) {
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

const workflowGlob = ".github/workflows/*.{yml,yaml}";
const packageStorePattern =
  /pnpm\/store|~\/\.npm|\/\.npm|\.cache\/pip|\.cache\/uv/;
const volatileCacheKeyPattern = /github\.sha|github\.run_id/;
const installCommandPattern = /\b(?:pnpm\s+install|npm\s+ci)\b/;

/**
 * Top-level `on:` section of a workflow YAML file.
 *
 * @param {string} text
 * @returns {string}
 */
function workflowOnSection(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^on:\s*(?:#.*)?$/.test(l));
  if (start < 0) return "";
  const section = [lines[start] ?? ""];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^[a-zA-Z0-9_-]+:/.test(line)) break;
    section.push(line);
  }
  return section.join("\n");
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
    const onSection = workflowOnSection(text);
    if (!/^\s*(?:-\s*)?pull_request(?::|\s|$)/m.test(onSection)) continue;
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
  const manifest = repo.paths.includes("package.json")
    ? readJsonc(repo.read("package.json"))
    : undefined;
  if (
    isRecord(manifest) &&
    typeof manifest.name === "string" &&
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
    const lines = repo.read(path).split("\n");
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

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] ?? "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const indent = raw.search(/\S/);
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
        keyLine = i + 1;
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
    const lines = repo.read(path).split("\n");
    const start = lines.findIndex((l) => /^jobs:\s*(?:#.*)?$/.test(l));
    if (start < 0) continue;
    let jobIndent = -1;
    let jobName = "";
    let jobLines = /** @type {{ line: number; text: string }[]} */ ([]);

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

    for (let i = start + 1; i < lines.length; i++) {
      const raw = lines[i] ?? "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const indent = raw.search(/\S/);
      if (indent === 0) break;
      if (jobIndent < 0) jobIndent = indent;
      if (indent === jobIndent) {
        flushJob();
        jobName = trimmed.replace(/:.*$/, "");
        jobLines = [];
      } else {
        jobLines.push({ line: i + 1, text: raw });
      }
    }
    flushJob();
  }
  return findings;
}

/** The CI-cost and workflow rules, in report order. */
export const ciRules = [
  tsconfigCopiesBase,
  eslintManyProjects,
  checkRunsTwice,
  slowCiSettings,
  thinWorkflows,
  workflowMissingConcurrency,
  workflowCrossOrgSecretsInherit,
  workflowCacheKeySha,
  workflowUncachedInstall,
  bareGetByLabel,
  diffWithoutMergeBase,
];
