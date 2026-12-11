import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { changedFiles } from "./changed-files.js";
import { lowerPriority, resolveLockTier, withCheckLock } from "./check-lock.js";
import { run, withoutGitEnv } from "./run.js";

const require = createRequire(import.meta.url);
/** ESLint's own bin script, from its package.json (its `exports` hide the file path). */
function eslintBin() {
  const manifest = require.resolve("eslint/package.json");
  const { bin } = JSON.parse(readFileSync(manifest, "utf8"));
  return join(dirname(manifest), typeof bin === "string" ? bin : bin.eslint);
}

const LINTABLE = /\.(?:[cm]?[jt]sx?)$/;
/** A change to one of these can alter the result for every file, so the whole repo is linted (RRDPLAT-170). */
const EVERY_FILE =
  /^(?:eslint\.config\.[cm]?[jt]s|package(?:-lock)?\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|tsconfig[^/]*\.json|buildproveship-guardrails\.json)$/;
export const CACHE_LOCATION = ".cache/eslint/";

/**
 * Which files to lint. A pull request lints the files it changes; main, nightly and local runs lint everything.
 * `BPS_LINT_SCOPE=full|changed` overrides the default (a pull request run is `GITHUB_EVENT_NAME=pull_request`).
 * @param {NodeJS.ProcessEnv} env
 * @returns {"changed" | "full"}
 */
export function lintScope(env) {
  const forced = env["BPS_LINT_SCOPE"];
  if (forced === "full" || forced === "changed") return forced;
  return env["GITHUB_EVENT_NAME"] === "pull_request" ? "changed" : "full";
}

/**
 * The ESLint arguments for a scope and the files a pull request changed.
 * @param {"changed" | "full"} scope
 * @param {string[]} changed repo-relative paths, deleted files already left out
 * @returns {string[] | undefined} the files to lint (`["."]` for everything), or undefined when nothing needs linting
 */
export function lintTargets(scope, changed) {
  if (scope === "full" || changed.some((file) => EVERY_FILE.test(file)))
    return ["."];
  const files = changed.filter((file) => LINTABLE.test(file));
  return files.length > 0 ? files : undefined;
}

/**
 * Narrow a repo's own list of lintable files to what this run must lint. For repos that run ESLint themselves (for
 * example one process per TypeScript program) instead of `buildproveship-hooks lint`: a pull request keeps only the
 * files it changed, and everything stays when a config, lockfile or tsconfig changed or the changes cannot be listed.
 * @param {string} root the repo root
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} files repo-relative files the repo would lint in a full run
 * @returns {string[]}
 */
export function filesToLint(root, env, files) {
  if (lintScope(env) === "full") return files;
  const result = changedFiles(root, env);
  if ("error" in result) return files;
  const targets = lintTargets("changed", result.files);
  if (targets === undefined) return [];
  if (targets[0] === ".") return files;
  const changed = new Set(targets);
  return files.filter((file) => changed.has(file));
}

/**
 * Lint with a persistent cache. The cache folder is kept between runs on the same machine.
 * @param {string} root the repo root
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} [extraArgs] passed to ESLint (for example `--fix`)
 * @returns {number} exit status
 */
export function lint(root, env, extraArgs = []) {
  const scope = lintScope(env);
  /** @type {string[]} */
  let changed = [];
  if (scope === "changed") {
    const result = changedFiles(root, env);
    if ("error" in result) {
      console.error(
        `lint: could not list changed files (${result.error}); linting everything`,
      );
      return runEslint(root, env, ["."], extraArgs);
    }
    changed = result.files;
  }
  const targets = lintTargets(scope, changed);
  if (!targets) {
    console.error("lint: no changed file needs linting");
    return 0;
  }
  console.error(
    `lint: ${targets[0] === "." ? "all files" : `${String(targets.length)} changed file(s)`} (${scope})`,
  );
  return runEslint(root, env, targets, extraArgs);
}

/**
 * @param {string} root
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} targets
 * @param {string[]} extraArgs
 */
function runEslint(root, env, targets, extraArgs) {
  const tier = resolveLockTier(
    undefined,
    env,
    targets[0] !== "." ? "light" : "heavy",
  );
  return withCheckLock(
    `lint ${root}`,
    (lockedEnv) => {
      lowerPriority(lockedEnv);
      return run(
        process.execPath,
        [
          eslintBin(),
          "--cache",
          "--cache-location",
          CACHE_LOCATION,
          "--cache-strategy",
          "content",
          "--max-warnings",
          "0",
          "--no-warn-ignored",
          ...extraArgs,
          ...targets,
        ],
        { cwd: root, env: withoutGitEnv(lockedEnv) },
      );
    },
    { env, tier },
  );
}
