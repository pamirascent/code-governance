import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
/** @import ts from "typescript" */
import { typescript } from "./typescript.js";

// Which tests and type-check projects a change can affect (RRDPLAT-171, generalising the behaviour-test selector of
// RRDSCRUM-778). A file is affected when it changed or imports an affected file, directly or through other files.
// Imports come from TypeScript's own pre-processor and module resolver (so `paths`, workspace packages and
// `.js`-to-`.ts` specifiers resolve the way the compiler resolves them), not from a hand-written parser.

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
/** Files that change how everything builds or runs: a diff touching one affects every file. */
const EVERYTHING =
  /^(?:package(?:-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.nvmrc|tsconfig[^/]*\.json|eslint\.config\.[cm]?[jt]s|buildproveship-guardrails\.json)$/;

/** @param {string[]} changed repo-relative paths */
export function changesEverything(changed) {
  return changed.some((file) => EVERYTHING.test(file));
}

/**
 * @param {string} root
 * @param {string} directory repo-relative
 * @returns {string[]} repo-relative source files, node_modules and dot folders skipped
 */
function sourceFiles(root, directory) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return sourceFiles(root, path);
    return SOURCE.test(entry.name) ? [path] : [];
  });
}

/**
 * The `paths` and `baseUrl` the compiler resolves imports with, from the root tsconfig.json when there is one.
 * @param {string} rootAbsolute
 * @returns {ts.CompilerOptions}
 */
function rootCompilerOptions(rootAbsolute) {
  const ts = typescript();
  const path = join(rootAbsolute, "tsconfig.json");
  if (!existsSync(path)) return {};
  const { config } = ts.readConfigFile(path, ts.sys.readFile);
  const { paths, baseUrl } = ts.parseJsonConfigFileContent(
    config ?? {},
    ts.sys,
    rootAbsolute,
  ).options;
  return { paths, baseUrl, pathsBasePath: rootAbsolute };
}

/**
 * For each repo file, the source files that import it.
 * @param {string} root
 * @param {{ sources?: string[] }} [options] `sources`: folders to read ("" is the repo root)
 * @returns {Map<string, Set<string>>}
 */
export function importersOf(root, options = {}) {
  const ts = typescript();
  const rootAbsolute = resolve(root);
  const compilerOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    ...rootCompilerOptions(rootAbsolute),
  };
  const importers = new Map();
  for (const file of (options.sources ?? [""]).flatMap((directory) =>
    sourceFiles(root, directory),
  )) {
    const from = join(rootAbsolute, file);
    const { importedFiles } = ts.preProcessFile(
      readFileSync(from, "utf8"),
      true,
      true,
    );
    for (const { fileName } of importedFiles) {
      const resolved = ts.resolveModuleName(
        fileName,
        from,
        compilerOptions,
        ts.sys,
      ).resolvedModule?.resolvedFileName;
      if (!resolved || resolved.includes("/node_modules/")) continue;
      const target = relative(rootAbsolute, resolved).replaceAll("\\", "/");
      if (target.startsWith("..")) continue;
      const set = importers.get(target) ?? new Set();
      set.add(file);
      importers.set(target, set);
    }
  }
  return importers;
}

/**
 * The changed files plus everything that imports them, transitively.
 * @param {Map<string, Set<string>>} importers
 * @param {string[]} changed
 * @returns {Set<string>}
 */
export function affectedFiles(importers, changed) {
  const seen = new Set();
  const queue = [...changed];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...(importers.get(file) ?? []));
  }
  return seen;
}

/**
 * The test files a change affects: every affected file that is a test, plus tests that name a changed file in a
 * `// Scans: <folder>` header (a test that lists files rather than importing them).
 * @param {string} root
 * @param {string[]} changed repo-relative changed files
 * @param {{ sources?: string[]; isTest?: (file: string) => boolean }} [options]
 * @returns {string[]} sorted; every test when a change affects everything
 */
export function affectedTests(root, changed, options = {}) {
  const isTest =
    options.isTest ?? ((file) => /\.test\.[cm]?[jt]sx?$/.test(file));
  const tests = (options.sources ?? [""])
    .flatMap((directory) => sourceFiles(root, directory))
    .filter(isTest);
  if (changesEverything(changed)) return tests.sort();
  const selected = affectedFiles(importersOf(root, options), changed);
  for (const test of tests) {
    const folders = scannedFolders(readFileSync(join(root, test), "utf8"));
    if (changed.some((file) => folders.some((folder) => under(file, folder))))
      selected.add(test);
  }
  return tests.filter((test) => selected.has(test)).sort();
}

/** @param {string} source the folders a test reads by listing, from its `// Scans: a b` header ("." is the repo) */
export function scannedFolders(source) {
  const line = /^\/\/ Scans:(.*)$/m.exec(source)?.[1] ?? "";
  return line.split(/[\s,]+/).filter(Boolean);
}

/**
 * @param {string} file
 * @param {string} folder
 */
const under = (file, folder) =>
  folder === "." || file === folder || file.startsWith(`${folder}/`);

/**
 * The tsconfig projects whose type check a change can affect: a project is selected when any file it compiles is
 * affected. A config change selects every project.
 * @param {string} root
 * @param {string[]} projects repo-relative tsconfig paths
 * @param {string[]} changed repo-relative changed files
 * @param {{ sources?: string[] }} [options]
 * @returns {string[]}
 */
export function affectedProjects(root, projects, changed, options = {}) {
  const ts = typescript();
  if (changesEverything(changed)) return [...projects];
  const selected = affectedFiles(importersOf(root, options), changed);
  return projects.filter((project) => {
    const path = join(root, project);
    const read = ts.readConfigFile(path, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      ts.sys,
      dirname(path),
    );
    return parsed.fileNames.some((file) =>
      selected.has(relative(resolve(root), file).replaceAll("\\", "/")),
    );
  });
}
