import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./run.js";

/**
 * A repo extends a shared hook without a custom `.husky/<hook>` file: list shell commands under
 * `"buildproveship-hooks": { "pre-commit": ["…"] }` in package.json. They run, in order, before the shared steps, and
 * the first failure stops the hook. A custom wrapper would make `install` refuse and leave a fresh worktree without
 * `.husky/_`, so no hook ever ran there (RRDPLAT-187).
 * @param {string} root the repo root
 * @param {string} hook
 * @returns {string[]}
 */
export function extensionCommands(root, hook) {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const commands = pkg["buildproveship-hooks"]?.[hook] ?? [];
  if (
    !Array.isArray(commands) ||
    commands.some((command) => typeof command !== "string")
  ) {
    throw new Error(
      `package.json "buildproveship-hooks".${hook} must be an array of shell commands`,
    );
  }
  return commands;
}

/**
 * @param {string} root
 * @param {string} hook
 * @param {{ cwd?: string; env?: NodeJS.ProcessEnv }} options
 * @returns {number} 0 when every extension command passed
 */
export function runExtensions(root, hook, options) {
  for (const command of extensionCommands(root, hook)) {
    const status = run("sh", ["-c", command], options);
    if (status !== 0) return status;
  }
  return 0;
}
