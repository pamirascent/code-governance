// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: reusable-buildproveship-release.yml's jobs and its real "Tag the new version" shell against a local fixture repository with a stub gh; it does not call GitHub, tag or deploy anything.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

/** @typedef {{ name?: string, uses?: string, run?: string, id?: string, with?: Record<string, string> }} Step */
/** @type {{ on: Record<string, any>, permissions: Record<string, string>, jobs: Record<string, { if?: string, needs?: string, permissions?: Record<string, string>, steps: Step[] }> }} */
const workflow = parse(
  readFileSync(
    new URL(
      "../.github/workflows/reusable-buildproveship-release.yml",
      import.meta.url,
    ),
    "utf8",
  ),
);

test("only a push to main tags, and UAT deploys only after a new tag", () => {
  assert.ok(workflow.on.workflow_call);
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(
    workflow.jobs.tag?.if,
    "github.event_name == 'push' && github.ref == 'refs/heads/main'",
  );
  assert.equal(workflow.jobs.tag?.permissions?.contents, "write");
  assert.equal(workflow.jobs.uat?.needs, "tag");
  assert.equal(workflow.jobs.uat?.if, "needs.tag.outputs.tag != ''");
  assert.equal(workflow.jobs.uat?.permissions, undefined, "no write token");
});

// Production stays the owner's one tap (RRDPLAT-40, Rahul, 5 Dec 2026).
test("the release starts the UAT deploy only, with a token limited to Actions on continuous-deployment", () => {
  const steps = workflow.jobs.uat?.steps ?? [];
  const app = steps.find((s) => s.id === "app");
  assert.equal(app?.with?.repositories, "continuous-deployment");
  assert.equal(app?.with?.["permission-actions"], "write");
  const start = String(
    steps.find((s) => s.name === "Start the UAT deploy")?.run,
  );
  assert.match(start, /inputs\[environment\]=uat"/);
  assert.ok(!/production/i.test(JSON.stringify(workflow.jobs)));
});

test("Tag the new version tags an untagged X.Y.Z and skips 0.0.0, a tagged version and a bad version", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bps release "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const work = join(root, "work");
  /** @param {string[]} args */
  const git = (args) =>
    execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
  mkdirSync(work);
  git(["init", "-q"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["commit", "-q", "--allow-empty", "-m", "fixture"]);
  git(["tag", "v1.0.0"]);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const calls = join(root, "gh-calls");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$@" >> "${calls}"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const step = workflow.jobs.tag?.steps.find(
    (s) => s.name === "Tag the new version",
  );
  assert.ok(step?.run);
  /** @param {string} version */
  const run = (version) => {
    writeFileSync(join(work, "package.json"), JSON.stringify({ version }));
    writeFileSync(calls, "");
    const output = join(root, `output-${version}`);
    writeFileSync(output, "");
    const result = spawnSync("bash", ["-e", "-c", String(step.run)], {
      cwd: work,
      env: {
        ...env,
        PATH: `${bin}:${env.PATH}`,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: join(root, "summary"),
        GITHUB_REPOSITORY: "example/app",
        SHA: "0123456789abcdef0123456789abcdef01234567",
      },
      encoding: "utf8",
    });
    return {
      status: result.status,
      output: readFileSync(output, "utf8"),
      calls: readFileSync(calls, "utf8"),
    };
  };
  const fresh = run("1.1.0");
  assert.equal(fresh.status, 0);
  assert.equal(fresh.output, "tag=v1.1.0\n");
  assert.match(
    fresh.calls,
    /repos\/example\/app\/git\/refs -f ref=refs\/tags\/v1\.1\.0 -f sha=0123456789abcdef0123456789abcdef01234567/,
  );
  for (const skipped of ["1.0.0", "0.0.0"]) {
    const result = run(skipped);
    assert.equal(result.status, 0, skipped);
    assert.equal(result.output, "tag=\n", skipped);
    assert.equal(result.calls, "", `${skipped} creates no tag`);
  }
  const bad = run("1.2");
  assert.notEqual(bad.status, 0);
  assert.equal(bad.calls, "");
});
