// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the thin-workflows guardrail (RRDPLAT-187) on throwaway git repos, and the shared callers and reusable workflows in this repo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { parse } from "yaml";
import { findAll } from "../guardrails/index.js";
import { rules } from "../guardrails/rules.js";
import { thinWorkflows } from "../guardrails/ci-rules.js";
import { repo } from "./guardrails-repo.js";

/** @param {Record<string, string>} files */
async function hits(files) {
  return (await findAll(await repo(files)))
    .filter((f) => f.rule === "thin-workflows")
    .map((f) => `${f.path}:${String(f.line)} ${f.severity ?? "error"}`);
}

const thin = `name: Release
on:
  push:
    tags: ["v*.*.*"]
jobs:
  release:
    uses: pamirascent/code-governance/.github/workflows/reusable-release-npm.yml@0123456789abcdef0123456789abcdef01234567
    secrets: inherit
`;
const stepped = `name: Release
on: workflow_dispatch
jobs:
  publish:
    runs-on: ubuntu-24.04
    steps:
      - run: npm publish
`;

describe("thin-workflows", () => {
  test("the rule is registered, so removing it fails this test", () => {
    assert.ok(rules.includes(thinWorkflows));
  });

  test("a thin caller is clean", async () => {
    assert.deepEqual(await hits({ ".github/workflows/release.yml": thin }), []);
  });

  test("a job with its own steps is reported (a warning in 14.2.0)", async () => {
    assert.deepEqual(await hits({ ".github/workflows/release.yml": stepped }), [
      ".github/workflows/release.yml:6 warning",
    ]);
  });

  test("steps in any job, at any indentation, are reported", async () => {
    const four = stepped.replace(/^ {2}/gm, "    ").replace("jobs:", "jobs:");
    assert.equal(
      (
        await hits({
          ".github/workflows/a.yml": `on: push\njobs:\n  one:\n    uses: pamirascent/code-governance/.github/workflows/x.yml@v1\n  two:\n    runs-on: x\n    steps: []\n`,
          ".github/workflows/b.yml": four,
        })
      ).length,
      2,
    );
  });

  test("a job calling some other workflow is reported", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/x.yml": thin.replace(
          "pamirascent/code-governance",
          "someone/else",
        ),
      }),
      [".github/workflows/x.yml:7 warning"],
    );
  });

  test("copilot-setup-steps.yml and the governance repo itself are allowed", async () => {
    assert.deepEqual(
      await hits({ ".github/workflows/copilot-setup-steps.yml": stepped }),
      [],
    );
    assert.deepEqual(
      await hits({
        ".github/workflows/release.yml": stepped,
        "package.json": '{ "name": "@pamirascent/code-governance" }',
      }),
      [],
    );
  });
});

describe("shared callers and reusable workflows", () => {
  for (const template of ["release-npm", "deploy-pages", "nightly"]) {
    test(`templates/workflows/${template}.yml is a thin caller`, async () => {
      const text = readFileSync(
        new URL(`../templates/workflows/${template}.yml`, import.meta.url),
        "utf8",
      );
      assert.deepEqual(await hits({ ".github/workflows/x.yml": text }), []);
    });
  }

  /** @param {string} name */
  const workflow = (name) =>
    parse(
      readFileSync(
        new URL(`../.github/workflows/${name}.yml`, import.meta.url),
        "utf8",
      ),
    );

  test("the release workflow needs the owner's approval and checks before it publishes", () => {
    const wf = workflow("reusable-release-npm");
    assert.ok(wf.on.workflow_call);
    const job = wf.jobs.publish;
    assert.equal(job.environment, "release");
    const names = job.steps.map((/** @type {{ name?: string }} */ s) => s.name);
    assert.ok(names.indexOf("Check") > names.indexOf("Install dependencies"));
    assert.ok(names.indexOf("Check") < names.indexOf("Publish"));
    assert.ok(names.indexOf("Packed-consumer e2e") < names.indexOf("Publish"));
    assert.equal(
      wf.on.workflow_call.inputs["check-command"].default,
      "npm run check",
    );
    assert.equal(wf.on.workflow_call.inputs.runner.default, "ubuntu-24.04");
  });

  test("the deploy workflow is callable with inherited secrets and no hard-coded project", () => {
    const wf = workflow("reusable-deploy-pages");
    assert.ok(wf.on.workflow_call.inputs["project-name"].required);
    assert.ok(wf.on.workflow_call.secrets.CLOUDFLARE_API_TOKEN.required);
  });
});
