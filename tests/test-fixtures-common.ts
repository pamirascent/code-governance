import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { EnvelopeScope } from "../src/adapter-envelope.js";
import { requireSupportedGit } from "./git-requirement.js";

export function makeEnvelopeScope(commitChar = "a"): EnvelopeScope {
  return {
    tenantId: "tenant-a",
    projectId: "project-1",
    repository: "acme/app",
    commitSha: commitChar.repeat(40),
    sourceId: "source-1",
    jobId: "job-1",
    attemptId: "attempt-1",
  };
}

export async function createGitSandbox(prefix: string): Promise<{
  root: string;
  git: (...args: string[]) => string;
}> {
  const root = await mkdtemp(`${tmpdir()}/${prefix}`);
  const git = (...args: string[]) =>
    execFileSync(requireSupportedGit(), args, {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: "/usr/bin",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
    }).trim();
  git("init", "-q");
  return { root, git };
}
