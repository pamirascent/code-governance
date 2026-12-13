// TypeScript program and CI memory-budget guardrails (RRDPLAT-150): disjoint tsconfigs, single type-check per program,
// no generated TypeScript source in compiler programs, and bounded Node heap flags.
import { parse as parseJsonc } from "jsonc-parser";
import { posix } from "node:path";
import { alwaysExcluded, generatedGlobs, matches } from "./shared.js";
import { lineLocator } from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./index.js").GuardrailsConfig} GuardrailsConfig */

const DEFAULT_MEMORY_BUDGET_MB = 4096;
const tsExtensions = "ts,tsx,mts,cts";
const tsAndJsExtensions = "ts,tsx,mts,cts,js,jsx,mjs,cjs";
const nonDeclarationTs = /\.(?:ts|tsx|mts|cts)$/;
const declarationFile = /\.d\.[cm]?ts$/;
const fixtureGlobs = ["**/fixtures/**", "**/__fixtures__/**", "**/testdata/**"];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} text @returns {Record<string, unknown> | undefined} */
function readJsoncObject(text) {
  const parsed = /** @type {unknown} */ (
    parseJsonc(text, [], { allowTrailingComma: true })
  );
  return isRecord(parsed) ? parsed : undefined;
}

/** @param {string} dir @param {string} spec */
function resolveFrom(dir, spec) {
  const cleaned = spec.replace(/^\.\//, "");
  return posix.normalize(dir === "" ? cleaned : `${dir}/${cleaned}`);
}

/**
 * Expand a TypeScript `include` or `exclude` entry to a minimatch glob relative to repo root.
 *
 * @param {string} dir
 * @param {string} entry
 * @param {string} extensions
 */
function expandTsPattern(dir, entry, extensions) {
  const resolved = resolveFrom(dir, entry).replace(/\/+$/, "");
  if (resolved === "." || resolved === "") return `**/*.{${extensions}}`;
  const last = posix.basename(resolved);
  if (last.includes(".") || last.endsWith("**")) return resolved;
  if (last.includes("*")) return `${resolved}.{${extensions}}`;
  return `${resolved}/**/*.{${extensions}}`;
}

/** @param {RepoFiles} repo @param {string} path @param {Set<string>} [seen] @returns {boolean} */
function allowsJs(repo, path, seen = new Set()) {
  if (seen.has(path) || !repo.paths.includes(path)) return false;
  seen.add(path);
  const cfg = readJsoncObject(repo.read(path));
  if (!cfg) return false;
  const opts = isRecord(cfg.compilerOptions) ? cfg.compilerOptions : undefined;
  if (opts && typeof opts.allowJs === "boolean") return opts.allowJs;
  const ext = typeof cfg.extends === "string" ? cfg.extends : undefined;
  if (!ext || !ext.startsWith(".")) return false;
  const target = resolveFrom(
    posix.dirname(path) === "." ? "" : posix.dirname(path),
    ext,
  );
  return allowsJs(
    repo,
    target.endsWith(".json") ? target : `${target}.json`,
    seen,
  );
}

/**
 * Collect tsconfigs that act as programs (not pure shared bases or solution files) and their matched root files.
 *
 * @param {RepoFiles} repo
 * @param {GuardrailsConfig} config
 */
function resolvePrograms(repo, config) {
  const generated = generatedGlobs(config);
  const paths = repo.paths.filter(
    (p) =>
      matches(p, "**/tsconfig*.json") &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...generated]),
  );
  /** @type {Set<string>} */
  const extendedTargets = new Set();
  /** @type {Map<string, Record<string, unknown>>} */
  const configs = new Map();
  for (const path of paths) {
    const cfg = readJsoncObject(repo.read(path));
    if (!cfg) continue;
    configs.set(path, cfg);
    const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
    const extList = Array.isArray(cfg.extends)
      ? cfg.extends
      : typeof cfg.extends === "string"
        ? [cfg.extends]
        : [];
    for (const ext of extList) {
      if (typeof ext === "string" && ext.startsWith(".")) {
        const target = resolveFrom(dir, ext);
        extendedTargets.add(
          target.endsWith(".json") ? target : `${target}.json`,
        );
      }
    }
  }

  /** @type {{ path: string; rootFiles: string[] }[]} */
  const programs = [];
  const sourceCandidates = repo.paths.filter(
    (p) =>
      !matches(p, [...alwaysExcluded, ...fixtureGlobs]) &&
      /\.[cm]?[jt]sx?$/.test(p) &&
      !declarationFile.test(p),
  );

  for (const [path, cfg] of configs) {
    const filesList = Array.isArray(cfg.files) ? cfg.files : null;
    const includeList = Array.isArray(cfg.include) ? cfg.include : null;
    // Solution configs (`"files": []` without `include`) and pure shared bases (`extends` targets with no files/include)
    // do not define overlapping compilation programs.
    if (filesList && filesList.length === 0 && !includeList) continue;
    if (!filesList && !includeList && extendedTargets.has(path)) continue;

    const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
    const extensions = allowsJs(repo, path) ? tsAndJsExtensions : tsExtensions;
    const excludes = (Array.isArray(cfg.exclude) ? cfg.exclude : []).filter(
      (x) => typeof x === "string",
    );
    const opts = isRecord(cfg.compilerOptions)
      ? cfg.compilerOptions
      : undefined;
    if (opts && typeof opts.outDir === "string") {
      excludes.push(opts.outDir);
    }
    const excludeGlobs = excludes.map((entry) =>
      expandTsPattern(dir, entry, tsAndJsExtensions),
    );
    /** @type {Set<string>} */
    const rootFiles = new Set();
    if (filesList) {
      for (const file of filesList) {
        if (typeof file !== "string") continue;
        const resolved = resolveFrom(dir, file);
        if (!declarationFile.test(resolved) && repo.paths.includes(resolved)) {
          rootFiles.add(resolved);
        }
      }
    }
    const includeEntries = includeList
      ? includeList.filter((x) => typeof x === "string")
      : filesList
        ? []
        : ["**/*"];
    if (includeEntries.length > 0) {
      const includeGlobs = includeEntries.map((entry) =>
        expandTsPattern(dir, entry, extensions),
      );
      for (const candidate of sourceCandidates) {
        if (
          matches(candidate, includeGlobs) &&
          (excludeGlobs.length === 0 || !matches(candidate, excludeGlobs))
        ) {
          rootFiles.add(candidate);
        }
      }
    }
    programs.push({ path, rootFiles: [...rootFiles].sort() });
  }
  return programs;
}

/**
 * RRDPLAT-150: Fail when two or more tsconfig programs own the same source file.
 *
 * @param {RepoFiles} repo
 * @param {GuardrailsConfig} config
 * @returns {Finding[]}
 */
function tsconfigOverlap(repo, config = {}) {
  const programs = resolvePrograms(repo, config);
  /** @type {Map<string, string[]>} */
  const owners = new Map();
  for (const program of programs) {
    for (const file of program.rootFiles) {
      owners.set(file, [...(owners.get(file) ?? []), program.path]);
    }
  }
  /** @type {Map<string, string[]>} */
  const pairFiles = new Map();
  for (const [file, tsconfigs] of owners) {
    if (tsconfigs.length < 2) continue;
    const key = tsconfigs.join(" & ");
    pairFiles.set(key, [...(pairFiles.get(key) ?? []), file]);
  }
  return [...pairFiles.entries()].map(([pair, files]) => {
    const firstConfig = pair.split(" & ")[0] ?? "tsconfig.json";
    const sample = files.slice(0, 3).join(", ");
    return {
      rule: "tsconfig-overlap",
      path: firstConfig,
      line: 0,
      severity: /** @type {const} */ ("warning"),
      message: `${pair} overlap on ${String(files.length)} root file(s) (e.g. ${sample}): make tsconfig includes/excludes disjoint`,
      text: pair,
    };
  });
}

/** @param {string} text */
function stripShellComments(text) {
  return text
    .split("\n")
    .filter((line) => !/^\s*(?:#|(?:echo|printf|say)\s)/.test(line))
    .map((line) => line.replace(/\s#\s.*$/, ""))
    .join("\n");
}

/** @param {string} text */
function expandRunAll(text) {
  return text.replace(
    /\b(?:run-[sp]|npm-run-all2?)((?:[ \t]+[^\s&|;)"']+)+)/g,
    (_m, names) =>
      String(names)
        .trim()
        .split(/\s+/)
        .filter((n) => !n.startsWith("-"))
        .map((n) => `npm run ${n}`)
        .join(" && "),
  );
}

/** @param {string} args @param {string} dir */
function tscTargetsFromArgs(args, dir) {
  const words = args.trim().split(/\s+/).filter(Boolean);
  if (words.includes("--clean") || words.includes("--version")) return [];
  const targets = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? "";
    if (w === "-p" || w === "--project") {
      const next = words[i + 1];
      if (next) targets.push(resolveFrom(dir, next));
      i += 1;
    } else if (w.startsWith("-p=") || w.startsWith("--project=")) {
      targets.push(resolveFrom(dir, w.slice(w.indexOf("=") + 1)));
    }
  }
  return targets.length > 0 ? targets : [resolveFrom(dir, "tsconfig.json")];
}

const scriptInvocationPattern =
  /\bp?npm\s+(?:run(?:-script)?\s+(?:(?:-s|--silent)\s+)?([\w:.-]+)|(test)\b)|(?:^|[\s;&|("'])(?:npx\s+|pnpm\s+exec\s+)?tsc\b((?:[ \t]+(?!&&|\|\||;)[^\s;&|)"']+)*)/gm;

/**
 * Recursively collect tsconfig paths type-checked by `command` within a package.
 *
 * @param {string} command
 * @param {Record<string, string>} scripts
 * @param {string} dir
 * @param {string[]} [stack]
 * @returns {string[]}
 */
function collectTscRuns(command, scripts, dir, stack = []) {
  /** @type {string[]} */
  const runs = [];
  const expanded = expandRunAll(stripShellComments(command));
  for (const match of expanded.matchAll(scriptInvocationPattern)) {
    const scriptName = match[1] ?? match[2];
    const tscArgs = match[3];
    if (tscArgs !== undefined) {
      runs.push(...tscTargetsFromArgs(tscArgs, dir));
      continue;
    }
    if (!scriptName || stack.includes(scriptName)) continue;
    const body = scripts[scriptName];
    if (typeof body !== "string") continue;
    runs.push(...collectTscRuns(body, scripts, dir, [...stack, scriptName]));
  }
  return runs;
}

/**
 * RRDPLAT-150: Fail when a package script type-checks the same tsconfig more than once.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function duplicateTypecheck(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const pkg = readJsoncObject(repo.read(path));
    if (!pkg || !isRecord(pkg.scripts)) continue;
    /** @type {Record<string, string>} */
    const scripts = {};
    for (const [k, v] of Object.entries(pkg.scripts)) {
      if (typeof v === "string") scripts[k] = v;
    }
    const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
    for (const [name, command] of Object.entries(scripts)) {
      const runs = collectTscRuns(command, scripts, dir, [name]);
      /** @type {Map<string, number>} */
      const counts = new Map();
      for (const tsconfig of runs) {
        counts.set(tsconfig, (counts.get(tsconfig) ?? 0) + 1);
      }
      for (const [tsconfig, count] of counts) {
        if (count < 2) continue;
        findings.push({
          rule: "duplicate-typecheck",
          path,
          line: 0,
          severity: /** @type {const} */ ("warning"),
          message: `script "${name}" type-checks ${tsconfig} ${String(count)} times: check each TypeScript program once`,
          text: `${name}: ${tsconfig}`,
        });
      }
    }
  }
  return findings;
}

/**
 * RRDPLAT-150: Fail when generated non-declaration `.ts` source is included in a tsconfig program.
 *
 * @param {RepoFiles} repo
 * @param {GuardrailsConfig} config
 * @returns {Finding[]}
 */
function generatedTsInProgram(repo, config = {}) {
  const generated = generatedGlobs(config);
  const generatedTs = repo.paths.filter(
    (p) =>
      !matches(p, [...alwaysExcluded, ...fixtureGlobs]) &&
      matches(p, generated) &&
      nonDeclarationTs.test(p) &&
      !declarationFile.test(p),
  );
  if (generatedTs.length === 0) return [];
  const generatedSet = new Set(generatedTs);
  const programs = resolvePrograms(repo, config);
  /** @type {Finding[]} */
  const findings = [];
  for (const program of programs) {
    for (const file of program.rootFiles) {
      if (!generatedSet.has(file)) continue;
      findings.push({
        rule: "generated-ts-in-program",
        path: file,
        line: 0,
        severity: /** @type {const} */ ("warning"),
        message: `generated TypeScript source is included in ${program.path}: emit .js + .d.ts (skipLibCheck skips .d.ts) or exclude it`,
        text: program.path,
      });
    }
  }
  return findings;
}

const maxOldSpacePattern = /--max-old-space-size(?:=|\s+)(\d+)/g;

/**
 * RRDPLAT-150: Fail when `--max-old-space-size` exceeds `memoryBudget.maxOldSpaceSizeMb` (default 4096 MB).
 *
 * @param {RepoFiles} repo
 * @param {GuardrailsConfig} config
 * @returns {Finding[]}
 */
function memoryBudget(repo, config = {}) {
  const limitMb =
    config.memoryBudget?.maxOldSpaceSizeMb ?? DEFAULT_MEMORY_BUDGET_MB;
  /** @type {Finding[]} */
  const findings = [];
  const targets = repo.paths.filter(
    (p) =>
      !matches(p, [...alwaysExcluded, ...fixtureGlobs]) &&
      matches(p, [
        "**/package.json",
        ".github/workflows/*.{yml,yaml}",
        "scripts/**/*.{sh,bash,js,mjs,cjs,ts,mts}",
      ]),
  );
  for (const path of targets) {
    const text = repo.read(path);
    const locate = lineLocator(text);
    for (const match of text.matchAll(maxOldSpacePattern)) {
      const valueMb = Number(match[1]);
      if (!Number.isFinite(valueMb) || valueMb <= limitMb) continue;
      findings.push({
        rule: "memory-budget",
        path,
        line: locate(match.index),
        severity: /** @type {const} */ ("warning"),
        message: `--max-old-space-size=${String(valueMb)} exceeds the ${String(limitMb)} MB budget: reduce TS/lint program memory or set memoryBudget.maxOldSpaceSizeMb with a reason`,
        text: match[0],
      });
    }
  }
  return findings;
}

/** TypeScript program & memory-budget rules (RRDPLAT-150). */
export const tsProgramRules = [
  tsconfigOverlap,
  duplicateTypecheck,
  generatedTsInProgram,
  memoryBudget,
];
