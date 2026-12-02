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
  for (const template of [
    "release-npm",
    "deploy-pages",
    "nightly",
    "buildproveship-deploy",
    "terraform",
    "production-users",
    "attested-publish",
  ]) {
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

  /** @type {Record<string, string[]>} the permissions each reusable deploy workflow needs from its caller */
  const deployWorkflows = {
    "reusable-buildproveship-deploy": ["id-token", "packages"],
    "reusable-terraform": ["id-token", "issues", "packages"],
    "reusable-production-users": ["id-token", "issues"],
  };

  for (const [name, needed] of Object.entries(deployWorkflows)) {
    test(`${name}.yml is callable, runs every job in an environment and asks only for what it needs`, () => {
      const wf = workflow(name);
      assert.ok(wf.on.workflow_call);
      assert.equal(wf.on.workflow_dispatch, undefined);
      for (const [id, job] of Object.entries(
        /** @type {Record<string, { environment?: string, "timeout-minutes"?: number }>} */ (
          wf.jobs
        ),
      )) {
        if (id === "route") continue; // only reads its inputs and names the environment
        assert.ok(job.environment, `${id} runs in a GitHub environment`);
        assert.ok(job["timeout-minutes"], `${id} has a timeout`);
      }
      assert.deepEqual(
        Object.keys(wf.permissions)
          .filter((p) => needed.includes(p))
          .sort(),
        needed,
      );
      assert.equal(wf.permissions.contents, "read");
    });
  }

  test("the attested publish verifies the attestation and the version before it publishes", () => {
    const wf = workflow("reusable-attested-publish");
    assert.ok(wf.on.workflow_call.inputs["source-repo"].required);
    assert.equal(wf.permissions.packages, "write");
    const names = wf.jobs.publish.steps.map(
      (/** @type {{ name?: string }} */ s) => s.name,
    );
    const publish = names.indexOf("Publish");
    assert.ok(
      names.indexOf("Verify it was built by the source release workflow") <
        publish,
    );
    assert.ok(
      names.indexOf("Package name and version match the tag") < publish,
    );
  });

  test("the BuildProveShip deploy takes a release tag on main, never a branch or a bare commit (RRDPLAT-190)", () => {
    const wf = workflow("reusable-buildproveship-deploy");
    const inputs = wf.on.workflow_call.inputs;
    assert.deepEqual(Object.keys(inputs), ["environment", "version"]);
    const steps =
      /** @type {{ name?: string; run?: string; with?: { ref?: string } }[]} */ (
        wf.jobs.build.steps
      );
    const check = steps.find((step) => step.name === "Check the version");
    assert.match(check?.run ?? "", /\^v\[0-9\]\+/);
    assert.ok(
      steps.some(
        (step) => step.with?.ref === "refs/tags/${{ inputs.version }}",
      ),
    );
    assert.ok(steps.some((step) => step.name === "The release tag is on main"));
  });

  test("UAT and Production deploy the same hosted stack folder; only the settings and profiles differ (RRDPLAT-11)", () => {
    const wf = workflow("reusable-buildproveship-deploy");
    const steps = /** @type {{ name?: string; run?: string }[]} */ (
      wf.jobs.deploy.steps
    );
    const start = steps.find(
      (step) => step.name === "Start the stack on the server",
    );
    assert.match(start?.run ?? "", /dir="buildproveship\/hosted"/);
    assert.doesNotMatch(start?.run ?? "", /buildproveship\/\$ENVIRONMENT/);
  });

  test("a release never goes backwards: both release workflows check the tag is the newest before publishing (RRDPLAT-190)", () => {
    for (const file of ["release.yml", "reusable-release-npm.yml"]) {
      const text = readFileSync(
        new URL(`../.github/workflows/${file}`, import.meta.url),
        "utf8",
      );
      const guard = text.indexOf("name: The tag is the newest release");
      assert.ok(guard > 0, file);
      assert.ok(
        guard < text.indexOf("npm publish") ||
          guard < text.indexOf("name: Publish"),
        file,
      );
    }
  });

  test("the deploy workflows keep owner approval, OIDC and concurrency", () => {
    assert.equal(
      workflow("reusable-buildproveship-deploy").jobs.deploy.environment,
      "${{ inputs.environment }}",
    );
    assert.equal(
      workflow("reusable-terraform").jobs.terraform.environment,
      "${{ needs.route.outputs.environment }}",
    );
    assert.equal(
      workflow("reusable-production-users").jobs.users.environment,
      "production",
    );
    for (const name of Object.keys(deployWorkflows)) {
      const wf = workflow(name);
      assert.equal(wf.concurrency["cancel-in-progress"], false);
      assert.equal(wf.permissions["id-token"], "write");
    }
  });

  test("the deploy callers pass every input of the reusable workflow", () => {
    for (const [template, name] of [
      ["buildproveship-deploy", "reusable-buildproveship-deploy"],
      ["terraform", "reusable-terraform"],
      ["production-users", "reusable-production-users"],
    ]) {
      const caller = parse(
        readFileSync(
          new URL(`../templates/workflows/${template}.yml`, import.meta.url),
          "utf8",
        ),
      );
      const [job] = Object.values(
        /** @type {Record<string, { with: object, secrets: string }>} */ (
          caller.jobs
        ),
      );
      assert.deepEqual(
        Object.keys(job.with).sort(),
        Object.keys(workflow(name).on.workflow_call.inputs).sort(),
      );
      assert.equal(job.secrets, "inherit");
      assert.deepEqual(
        Object.keys(caller.on.workflow_dispatch.inputs).sort(),
        Object.keys(job.with).sort(),
      );
    }
  });
});
