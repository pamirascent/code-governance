// Guardrails that keep CI cheap (RRDPLAT-169, RRDPLAT-173): one shared TypeScript base, one lint program, and every
// check run exactly once per pull request. Each is a pure function of the repo's files, like the rules in rules.js.
import { parse as parseJsonc } from "jsonc-parser";
import { posix } from "node:path";
import { matches } from "./rules.js";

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
    const line = text.slice(0, list.index).split("\n").length;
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
