// P11: a test file that no runner picks up (extracted from review-rules.js to keep files under 500 LOC).
import { posix } from "node:path";
import { isRecord } from "./dependency-rules.js";
import { alwaysExcluded, matches, skillCopies } from "./shared.js";

/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./shared.js").Rule} Rule */

const testFile = "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const fixtureGlobs = [
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/testdata/**",
  "**/*.d.ts",
];
/** Templates are copied into other repos, so their links resolve there, not here. */
const templateGlobs = ["**/templates/**"];

export const runnerConfigNames = {
  vitest: "{vitest,vite}.config.{ts,mts,cts,js,mjs,cjs}",
  vitestWorkspace: "vitest.workspace.{ts,mts,js,mjs,json}",
  jest: "jest.config.{ts,mts,cts,js,mjs,cjs,json}",
  playwright: "playwright.config.{ts,mts,cts,js,mjs,cjs}",
};

/**
 * Each package.json in the repo with its folder ("" at the root) and its scripts.
 *
 * @param {RepoFiles} repo
 */
export function packages(repo) {
  return repo.paths
    .filter((p) => matches(p, "**/package.json"))
    .flatMap((path) => {
      /** @type {unknown} */
      let pkg;
      try {
        pkg = JSON.parse(repo.read(path));
      } catch {
        return []; // dependency-source reports a package.json that does not parse
      }
      if (!isRecord(pkg)) return [];
      /** @type {Record<string, string>} */
      const scripts = {};
      if (isRecord(pkg.scripts)) {
        for (const [name, command] of Object.entries(pkg.scripts)) {
          if (typeof command === "string") scripts[name] = command;
        }
      }
      const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
      return [{ path, dir, pkg, scripts }];
    });
}

/** @param {string} dir @param {string} relative */
function inDir(dir, relative) {
  return posix.normalize(dir === "" ? relative : `${dir}/${relative}`);
}

/** @param {string} path @param {string} dir */
function isUnder(path, dir) {
  return dir === "" || path.startsWith(`${dir}/`);
}

/** @param {string} command */
function commandTokens(command) {
  return command
    .split(/[\s;&|()]+/)
    .map((t) => t.replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

/** Config files a command names with `--config x`, `--config=x` or `-c x`. @param {string[]} tokens */
function configTokens(tokens) {
  return tokens.flatMap((token, i) => {
    if (token.startsWith("--config=")) return [token.slice(9)];
    if (token === "--config" || token === "-c") return [tokens[i + 1] ?? ""];
    return [];
  });
}

/** Path or glob arguments of a command (not flags, not script or binary names). @param {string[]} tokens */
function pathTokens(tokens) {
  return tokens.filter(
    (t) =>
      !t.startsWith("-") &&
      !t.includes("=") &&
      (t.includes("/") ||
        t.includes("*") ||
        /\.(?:[cm]?[jt]sx?)$/.test(t) ||
        /^[\w.-]+$/.test(t)),
  );
}

const outputSegment = /^(?:dist|build|\.build|out)$/;
/** `node <runner file>` without `--test`: a runner script that finds the tests itself. */
const customRunner =
  /(?:^|[\s;&|])node\s+(?:--[\w-]+(?:=\S+)?\s+)*(?!--test)[\w./-]*(?:test|spec)[\w.-]*runner[\w.-]*\.[cm]?[jt]s\b/;

/**
 * A path or glob into build output (`dist/tests/*.test.js`) also covers the source it was compiled from
 * (`tests/a.test.ts`): compare without the extension, dropping leading folders up to the source root.
 *
 * @param {string} token
 */
function compiledSource(token) {
  const parts = posix.normalize(token).split("/");
  const at = parts.findIndex((part) => outputSegment.test(part));
  if (at === -1) return undefined;
  const rest = parts.slice(at + 1);
  const stem = (/** @type {string} */ p) => p.replace(/\.[cm]?[jt]sx?$/, "");
  return (/** @type {string} */ dir) => (/** @type {string} */ path) =>
    isUnder(path, dir) &&
    rest.some((_, i) => {
      const glob = stem(rest.slice(i).join("/"));
      const relative = stem(dir === "" ? path : path.slice(dir.length + 1));
      return (
        glob !== "" && (matches(relative, glob) || isUnder(relative, glob))
      );
    });
}

/** Array fields of runner configs that list test globs. */
const includeField = {
  include: /\binclude\s*:\s*\[([^\]]*)\]/g,
  testMatch: /\btestMatch\s*:\s*\[([^\]]*)\]/g,
};

/** String literals inside `include: [ … ]` or `testMatch: [ … ]` arrays. @param {string} text @param {"include" | "testMatch"} key */
function arrayStrings(text, key) {
  return [...text.matchAll(includeField[key])].flatMap((m) =>
    [...(m[1] ?? "").matchAll(/["'`]([^"'`]+)["'`]/g)].map((s) => s[1] ?? ""),
  );
}

/**
 * Predicates saying which test files the runners in one package pick up.
 *
 * @param {RepoFiles} repo
 * @param {{ dir: string; scripts: Record<string, string> }} pkg
 * @returns {((path: string) => boolean)[]}
 */
function runnerCoverage(repo, pkg) {
  /** @type {((path: string) => boolean)[]} */
  const covers = [];
  const commands = Object.values(pkg.scripts);
  const allIn = (/** @type {string} */ dir) => (/** @type {string} */ path) =>
    isUnder(path, dir);
  /** @param {string} glob */
  const byGlob = (glob) => (/** @type {string} */ path) =>
    matches(path, glob) || isUnder(path, glob.replace(/\/$/, ""));
  const ownConfig = (/** @type {string} */ names) =>
    repo.paths.filter(
      (p) => posix.dirname(p) === (pkg.dir || ".") && matches(p, `**/${names}`),
    );
  const named = commands.flatMap((c) =>
    configTokens(commandTokens(c)).map((t) => inDir(pkg.dir, t)),
  );
  const uses = (/** @type {RegExp} */ re) => commands.some((c) => re.test(c));

  for (const command of commands) {
    const tokens = commandTokens(command);
    const testIndex = tokens.findIndex((t) => t === "--test");
    for (const token of pathTokens(tokens)) {
      covers.push(byGlob(inDir(pkg.dir, token)));
      const compiled = compiledSource(token);
      if (compiled) covers.push(compiled(pkg.dir));
    }
    // A test script that runs its own runner file (`node scripts/test-runner.mjs`) decides itself what it runs.
    if (customRunner.test(command)) covers.push(allIn(pkg.dir));
    // `node --test` with no file argument runs Node's default patterns over the folder.
    if (
      testIndex !== -1 &&
      pathTokens(tokens.slice(testIndex + 1)).every((t) => /^[\w.-]+$/.test(t))
    ) {
      covers.push(allIn(pkg.dir));
    }
  }

  const vitestConfigs = [
    ...ownConfig(runnerConfigNames.vitest),
    ...ownConfig(runnerConfigNames.vitestWorkspace),
    ...named.filter((p) => /vite(?:st)?\.(?:config|workspace)\./.test(p)),
  ].filter((p) => repo.paths.includes(p));
  const jestConfigs = [
    ...ownConfig(runnerConfigNames.jest),
    ...named.filter((p) => /jest\.config\./.test(p)),
  ].filter((p) => repo.paths.includes(p));
  const playwrightConfigs = [
    ...ownConfig(runnerConfigNames.playwright),
    ...named.filter((p) => /playwright[\w.-]*\.config\./.test(p)),
  ].filter((p) => repo.paths.includes(p));

  for (const [used, configs, key] of /** @type {const} */ ([
    [
      uses(/\bvitest\b/) || vitestConfigs.some((p) => /vitest/.test(p)),
      vitestConfigs,
      "include",
    ],
    [uses(/\bjest\b/) || jestConfigs.length > 0, jestConfigs, "testMatch"],
  ])) {
    if (!used) continue;
    const globs = configs.flatMap((p) =>
      arrayStrings(repo.read(p), key).map((g) => inDir(posix.dirname(p), g)),
    );
    if (globs.length === 0) covers.push(allIn(pkg.dir));
    else for (const glob of globs) covers.push(byGlob(glob));
  }

  if (uses(/\bplaywright\s+test\b/) || playwrightConfigs.length > 0) {
    for (const config of playwrightConfigs) {
      const dir = posix.dirname(config) === "." ? "" : posix.dirname(config);
      const text = repo.read(config);
      const testDirs = [
        ...text.matchAll(/\btestDir\s*:\s*(["'`])([^"'`]+)\1/g),
      ].map((m) => inDir(dir, m[2] ?? ""));
      // A testDir built with path.join() cannot be read statically: count the config folder.
      const computed = /\btestDir\s*:\s*[^"'`\s]/.test(text);
      if (testDirs.length === 0 || computed) covers.push(allIn(dir));
      for (const testDir of testDirs)
        covers.push(allIn(testDir === "." ? "" : testDir));
    }
  }
  return covers;
}

/**
 * P11: every `*.test.*` / `*.spec.*` file is matched by a package script, the Vitest or Jest `include`/`testMatch`, a
 * Playwright `testDir`, or `node --test`'s defaults; `contact-email.test.mjs` ran nowhere.
 *
 * @type {Rule}
 */
export function unrunTestFile(repo) {
  const covers = packages(repo).flatMap((pkg) => runnerCoverage(repo, pkg));
  return repo.paths
    .filter(
      (p) =>
        matches(p, testFile) &&
        !matches(p, [
          ...fixtureGlobs,
          ...templateGlobs,
          ...skillCopies,
          ...alwaysExcluded,
        ]),
    )
    .filter((path) => !covers.some((covered) => covered(path)))
    .map((path) => ({
      rule: "unrun-test-file",
      path,
      line: 0,
      message:
        "no package script, Vitest/Jest include, Playwright testDir or node --test run picks up this test file: add it to the runner or delete it",
    }));
}
