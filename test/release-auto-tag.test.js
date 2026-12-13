// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: release.yml's trigger, job order and the real "Untagged version" shell against a local fixture repository; it does not call GitHub or publish anything.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  loadWorkflowYaml,
  makeWorkflowSandbox,
} from "./release-workflow-helpers.js";

/** @typedef {{ name?: string, uses?: string, run?: string, id?: string }} Step */
/** @type {{ on: Record<string, any>, permissions: Record<string, string>, jobs: Record<string, { if?: string, needs?: string, permissions?: Record<string, string>, outputs?: Record<string, string>, env?: Record<string, string>, steps: Step[] }> }} */
const workflow = loadWorkflowYaml("../.github/workflows/release.yml");

test("a merge to main that touches package.json starts the release; tags never do", () => {
  assert.deepEqual(workflow.on.push, {
    branches: ["main"],
    paths: ["package.json"],
  });
  assert.ok("workflow_dispatch" in workflow.on, "manual retry");
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(
    workflow.jobs.version?.if,
    "github.ref == 'refs/heads/main' && (github.event_name != 'workflow_dispatch' || inputs.backfill_npmjs_tag == '')",
  );
});

test("publish runs only for an untagged version, and tags only after the checks pass", () => {
  const publish = workflow.jobs.publish;
  assert.ok(publish);
  assert.equal(publish.needs, "version");
  assert.equal(publish.if, "needs.version.outputs.tag != ''");
  assert.equal(publish.permissions?.contents, "write");
  const names = publish.steps.map((step) => step.name ?? step.uses ?? "");
  const checks = names.indexOf("Checks");
  const tag = names.indexOf("Create the release tag");
  const attest = names.findIndex((name) =>
    name.startsWith("actions/attest-build-provenance"),
  );
  const release = names.indexOf("Attach the tarball to the Release");
  assert.ok(checks >= 0 && tag > checks, "tag after checks");
  assert.ok(attest > tag && release > tag, "tag before attest and release");
  assert.ok(
    !JSON.stringify(workflow).includes("GITHUB_REF_NAME"),
    "the tag comes from package.json, never from the triggering ref",
  );
});

test("Untagged version reads package.json and skips a version that is already tagged", (t) => {
  const { root, env, git, initRepo } = makeWorkflowSandbox(
    t,
    "release auto tag ",
  );
  const work = join(root, "work");
  initRepo(work);
  const step = workflow.jobs.version?.steps.find(
    (s) => s.name === "Untagged version",
  );
  assert.ok(step?.run);
  /** @param {string} version */
  const run = (version) => {
    writeFileSync(join(work, "package.json"), JSON.stringify({ version }));
    const output = join(root, `output-${version}`);
    writeFileSync(output, "");
    const result = spawnSync("bash", ["-e", "-c", String(step.run)], {
      cwd: work,
      env: { ...env, GITHUB_OUTPUT: output },
      encoding: "utf8",
    });
    return { status: result.status, output: readFileSync(output, "utf8") };
  };
  writeFileSync(
    join(work, "package.json"),
    JSON.stringify({ version: "1.1.0" }),
  );
  git(work, ["add", "."]);
  git(work, ["commit", "-qm", "fixture: 1.1.0"]);
  git(work, ["tag", "v1.1.0"]);

  assert.deepEqual(run("1.2.0"), { status: 0, output: "tag=v1.2.0\n" });
  assert.deepEqual(run("1.1.0"), { status: 0, output: "tag=\n" });
  assert.notEqual(run("1.2").status, 0, "a malformed version fails");
});
