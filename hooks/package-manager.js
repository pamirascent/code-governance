import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Detect whether a repository uses pnpm or npm based on committed lockfiles or `packageManager`.
 * @param {string} root
 * @returns {"pnpm" | "npm"}
 */
function detectPackageManager(root) {
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (
    existsSync(join(root, "package-lock.json")) ||
    existsSync(join(root, "npm-shrinkwrap.json"))
  )
    return "npm";
  try {
    /** @type {unknown} */
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (
      pkg !== null &&
      typeof pkg === "object" &&
      "packageManager" in pkg &&
      typeof pkg.packageManager === "string" &&
      pkg.packageManager.startsWith("pnpm@")
    ) {
      return "pnpm";
    }
  } catch {
    // Missing or unreadable package.json falls back to npm.
  }
  return "npm";
}

/**
 * Whether the checkout has a committed pnpm or npm lockfile.
 * @param {string} root
 * @returns {boolean}
 */
export function hasCommittedLockfile(root) {
  return (
    existsSync(join(root, "pnpm-lock.yaml")) ||
    existsSync(join(root, "package-lock.json")) ||
    existsSync(join(root, "npm-shrinkwrap.json"))
  );
}

/**
 * Frozen lockfile install command for the repository's package manager.
 * @param {string} root
 * @returns {{ command: "pnpm" | "npm"; args: string[] }}
 */
export function installCommand(root) {
  return detectPackageManager(root) === "pnpm"
    ? { command: "pnpm", args: ["install", "--frozen-lockfile"] }
    : { command: "npm", args: ["ci"] };
}

/**
 * Package script invocation for the repository's package manager.
 * @param {string} root
 * @param {string} script
 * @param {{ silent?: boolean }} [options]
 * @returns {{ command: "pnpm" | "npm"; args: string[] }}
 */
export function runScriptCommand(root, script, options = {}) {
  const silent = options.silent ?? false;
  return {
    command: detectPackageManager(root),
    args: silent ? ["run", "--silent", script] : ["run", script],
  };
}
