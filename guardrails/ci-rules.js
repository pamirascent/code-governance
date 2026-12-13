// Guardrails that keep CI cheap (RRDPLAT-169, RRDPLAT-173): one shared TypeScript base, one lint program, and every
// check run exactly once per pull request. Workflow-specific rules live in workflow-rules.js.
import { posix } from "node:path";
import { isRecord, parseJsoncLoose } from "./dependency-rules.js";
import { matches } from "./shared.js";
import { lineLocator } from "./syntax.js";
import {
  packageManifest,
  prGateWorkflowChecks,
  thinWorkflows,
  workflowCacheKeySha,
  workflowCrossOrgSecretsInherit,
  workflowMissingConcurrency,
  workflowRules,
  workflowUncachedInstall,
} from "./workflow-rules.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const exactPackageManagerPattern =
  /^(pnpm|npm|yarn)@\d+\.\d+\.\d+(?:\+sha\d+\.[0-9a-f]+)?$/;

const lockfileManagers = /** @type {const} */ ([
  ["pnpm-lock.yaml", "pnpm"],
  ["package-lock.json", "npm"],
  ["yarn.lock", "yarn"],
]);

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
 * Iterate `[packagePath, scriptName, command]` entries across all package.json manifests.
 *
 * @param {RepoFiles} repo
 * @returns {{ path: string; name: string; command: string }[]}
 */
function packageScripts(repo) {
  /** @type {{ path: string; name: string; command: string }[]} */
  const entries = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const manifest = parseJsoncLoose(repo.read(path));
    const scripts =
      isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {};
    for (const [name, value] of Object.entries(scripts)) {
      if (typeof value === "string")
        entries.push({ path, name, command: value });
    }
  }
  return entries;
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
  const config = parseJsoncLoose(repo.read(path));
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
    const config = parseJsoncLoose(repo.read(path));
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
  for (const { path, name, command } of packageScripts(repo)) {
    const steps = command.split("&&").map((step) => step.trim());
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
  for (const { path, name, command } of packageScripts(repo)) {
    if (runsManyTestFiles(command) && !command.includes("--test-concurrency")) {
      findings.push({
        rule: "test-concurrency",
        path,
        line: 0,
        message: `script "${name}" runs node --test without --test-concurrency (the default is 1 file at a time on a 2-vCPU runner)`,
        text: command,
      });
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

/**
 * RRDPLAT-278: Root package.json with a lockfile must pin `packageManager` to an exact `<pm>@<x.y.z>` version.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function packageManagerPin(repo) {
  const manifest = packageManifest(repo);
  if (!manifest) return [];
  const presentLockfiles = lockfileManagers.filter(([file]) =>
    repo.paths.includes(file),
  );
  if (presentLockfiles.length === 0) return [];
  const pin =
    typeof manifest.packageManager === "string" ? manifest.packageManager : "";
  const match = exactPackageManagerPattern.exec(pin);
  if (!match) {
    return [
      {
        rule: "package-manager-pin",
        path: "package.json",
        line: 0,
        severity: "warning",
        message:
          'root package.json must pin "packageManager" to an exact version (for example "pnpm@12.28.0" or "npm@11.4.2")',
        text: pin,
      },
    ];
  }
  const pinnedManager = match[1];
  const expectedManagers = presentLockfiles.map(([, mgr]) => mgr);
  if (
    !expectedManagers.includes(
      /** @type {"pnpm" | "npm" | "yarn"} */ (pinnedManager),
    )
  ) {
    return [
      {
        rule: "package-manager-pin",
        path: "package.json",
        line: 0,
        severity: "warning",
        message: `packageManager "${pin}" does not match lockfile (${presentLockfiles.map(([f]) => f).join(", ")})`,
        text: pin,
      },
    ];
  }
  return [];
}

export {
  prGateWorkflowChecks,
  thinWorkflows,
  workflowCacheKeySha,
  workflowCrossOrgSecretsInherit,
  workflowMissingConcurrency,
  workflowUncachedInstall,
};

/** The CI-cost and workflow rules, in report order. */
export const ciRules = [
  tsconfigCopiesBase,
  eslintManyProjects,
  checkRunsTwice,
  slowCiSettings,
  packageManagerPin,
  ...workflowRules,
  bareGetByLabel,
  diffWithoutMergeBase,
];
