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

/** A step that runs a check the shared reusable CI workflow already runs through its check command. */
const sharedCheck =
  /\b(?:eslint|tsc|prettier|npm\s+(?:run\s+)?(?:lint|typecheck|check(?::\w+)?|verify(?::\w+)?)|buildproveship-(?:guardrails|hooks\s+verify))\b/;

/**
 * @param {string} text
 * @returns {{ line: number; command: string }[]} lines of `run:` steps (block scalars included)
 */
function runLines(text) {
  const lines = text.split("\n");
  /** @type {{ line: number; command: string }[]} */
  const runs = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i] ?? "");
    if (!match) continue;
    const indent = (match[1] ?? "").length;
    const inline = (match[2] ?? "").trim();
    if (inline && !/^[|>]/.test(inline)) {
      runs.push({ line: i + 1, command: inline });
      continue;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j] ?? "";
      if (next.trim() && next.search(/\S/) <= indent) break;
      if (next.trim()) runs.push({ line: j + 1, command: next.trim() });
    }
  }
  return runs;
}

/**
 * RRDPLAT-173: a repo that calls the shared `reusable-ci.yml` gets lint, type check and tests from its check command;
 * another pull-request workflow that runs them again pays for them twice. A script that lists the same `npm run`
 * step twice does the same inside one run.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function checkRunsTwice(repo) {
  /** @type {Finding[]} */
  const findings = [];
  const workflows = repo.paths.filter((p) =>
    matches(p, ".github/workflows/*.{yml,yaml}"),
  );
  const callsShared = workflows.some((p) =>
    /uses:\s*\S*reusable-ci\.yml/.test(repo.read(p)),
  );
  if (callsShared) {
    for (const path of workflows) {
      const text = repo.read(path);
      const runsOnPullRequest = /\bpull_request\b/.test(text);
      const isReusable = /\bworkflow_call\b/.test(text);
      if (!runsOnPullRequest || isReusable) continue;
      for (const { line, command } of runLines(text)) {
        if (!sharedCheck.test(command)) continue;
        findings.push({
          rule: "check-runs-twice",
          path,
          line,
          message: `"${command}" runs on pull requests, and the shared reusable-ci.yml already runs it through its check command: remove it here`,
          text: command,
        });
      }
    }
  }
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const manifest = readJsonc(repo.read(path));
    const scripts =
      isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {};
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value !== "string") continue;
      const steps = value.split("&&").map((step) => step.trim());
      const repeated = steps.find(
        (step, i) => /^npm run \S+$/.test(step) && steps.indexOf(step) !== i,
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
 * 30 Nov 2026: `node --test` runs one file at a time by default, which on a 2-vCPU runner serialises the suite; and a
 * `--cache-location` the shared reusable-ci does not restore is rebuilt from nothing on every run. The shared workflow
 * restores `.cache/eslint`, `.cache/tsc` and `.cache/prettier`; any other cache path must be in the caller's `cache-paths` input.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function slowCiSettings(repo) {
  /** @type {Finding[]} */
  const findings = [];
  const callers = repo.paths
    .filter((p) => matches(p, ".github/workflows/*.{yml,yaml}"))
    .map((p) => repo.read(p))
    .filter((text) => /uses:\s*\S*reusable-ci\.yml/.test(text));
  const restored = [
    ".cache/eslint",
    ".cache/tsc",
    ".cache/prettier",
    ...callers,
  ];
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
      if (callers.length === 0) continue;
      for (const m of value.matchAll(/--cache-location\s+(\S+)/g)) {
        const cache = (m[1] ?? "").replace(/^\.\//, "");
        if (restored.some((r) => r.includes(cache))) continue;
        findings.push({
          rule: "cache-not-restored",
          path,
          line: 0,
          message: `script "${name}" writes ${cache}, which the shared reusable-ci does not restore: use .cache/eslint, .cache/tsc or .cache/prettier, or list it in the cache-paths input`,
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

/** The CI-cost and workflow rules, in report order. */
export const ciRules = [
  tsconfigCopiesBase,
  eslintManyProjects,
  checkRunsTwice,
  slowCiSettings,
  thinWorkflows,
  bareGetByLabel,
  diffWithoutMergeBase,
];
