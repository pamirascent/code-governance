import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../guardrails/index.js";
import { runExtensions } from "./extend.js";
import { capture, run, reportTime } from "./run.js";

const require = createRequire(import.meta.url);
const SHARED_CONFIG = fileURLToPath(
  new URL("./lint-staged.config.js", import.meta.url),
);
const BUDGET_SECONDS = 10;

/**
 * A repo's own lint-staged config wins: a `lint-staged` key in package.json, `.lintstagedrc*` or `lint-staged.config.*`.
 * @param {string} root
 */
function hasOwnLintStagedConfig(root) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if ("lint-staged" in pkg) return true;
  return readdirSync(root).some((name) =>
    /^(\.lintstagedrc|lint-staged\.config\.)/.test(name),
  );
}

/** The staged files, deleted ones left out. @param {string} root */
function stagedFiles(root) {
  const diff = capture(
    "git",
    [
      "diff",
      "--cached",
      "--name-only",
      "--no-renames",
      "--diff-filter=d",
      "-z",
    ],
    { cwd: root },
  );
  return diff.stdout.split("\0").filter(Boolean);
}

/**
 * lint-staged (lint, auto-fix and format the staged files), then the static guardrails on the staged files, then
 * gitleaks on the staged diff. The guardrails step catches, before the commit exists, what ESLint cannot fix: a long
 * string written twice, an old brand name in any file type, a diff without the merge base (RRDPLAT-180).
 * @param {string} root the repo root
 */
export async function preCommit(root) {
  const startedAt = Date.now();
  const extended = existsSync(join(root, "package.json"))
    ? runExtensions(root, "pre-commit", { cwd: root })
    : 0;
  if (extended !== 0) return extended;
  const configArgs =
    existsSync(join(root, "package.json")) && hasOwnLintStagedConfig(root)
      ? []
      : ["--config", SHARED_CONFIG];
  const lintStaged = run(
    process.execPath,
    [require.resolve("lint-staged/bin"), ...configArgs],
    { cwd: root },
  );
  if (lintStaged !== 0) return lintStaged;
  const staged = stagedFiles(root);
  if (staged.length > 0) {
    console.log("▷ buildproveship-guardrails --static (staged files)");
    const guards = await check(root, { staticOnly: true, only: staged });
    if (guards !== 0) return guards;
  }
  // `gitleaks git --staged` replaces the deprecated `gitleaks protect --staged`.
  const leaks = run(
    "gitleaks",
    ["git", "--staged", "--redact", "--no-banner", "--exit-code", "1"],
    { cwd: root },
  );
  reportTime("pre-commit", startedAt, BUDGET_SECONDS);
  return leaks;
}
