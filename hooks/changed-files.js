import { capture } from "./run.js";

/**
 * The files a pull request changes against its merge target, deleted files left out. The target is
 * `origin/<GITHUB_BASE_REF>` in CI and `origin/main` elsewhere.
 * @param {string} root
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ files: string[] } | { error: string }}
 */
export function changedFiles(root, env) {
  const base = env["GITHUB_BASE_REF"]
    ? `origin/${env["GITHUB_BASE_REF"]}`
    : "origin/main";
  const diff = capture(
    "git",
    [
      "diff",
      "--name-only",
      "--no-renames",
      "--diff-filter=d",
      "-z",
      `${base}...HEAD`,
    ],
    { cwd: root },
  );
  return diff.status === 0
    ? { files: diff.stdout.split("\0").filter(Boolean) }
    : { error: diff.stderr };
}
