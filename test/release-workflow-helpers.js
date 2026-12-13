import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

/** @param {string} relPath */
export function loadWorkflowYaml(relPath) {
  return parse(readFileSync(new URL(relPath, import.meta.url), "utf8"));
}

/** @param {import("node:test").TestContext} t @param {string} prefix */
export function makeWorkflowSandbox(t, prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  /** @param {string} cwd @param {string[]} args */
  const git = (cwd, args) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  /** @param {string} dir */
  const initRepo = (dir) => {
    git(root, ["init", "-q", dir]);
    git(dir, ["config", "user.name", "Fixture"]);
    git(dir, ["config", "user.email", "fixture@example.invalid"]);
  };
  return { root, env, git, initRepo };
}
