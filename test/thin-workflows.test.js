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

  test("the BuildProveShip images are built for ARM and x86 and joined in deploy under one tag (RRDPLAT-118, owner, 4 Dec 2026)", () => {
    const wf = workflow("reusable-buildproveship-deploy");
    const legs = /** @type {{ arch: string; runner: string }[]} */ (
      wf.jobs.build.strategy.matrix.include
    );
    assert.deepEqual(legs.map((leg) => `${leg.arch} ${leg.runner}`).sort(), [
      "amd64 ubuntu-24.04",
      "arm64 ubuntu-24.04-arm",
    ]);
    assert.equal(wf.jobs.images, undefined);
    assert.deepEqual(wf.jobs.deploy.needs, "build");
    const buildSteps =
      /** @type {{ id?: string; name?: string; run?: string; if?: string }[]} */ (
        wf.jobs.build.steps
      );
    const ecrCheckIndex = buildSteps.findIndex((step) => step.id === "ecr");
    const installIndex = buildSteps.findIndex(
      (step) => step.name === "Install and build",
    );
    assert.ok(ecrCheckIndex >= 0 && ecrCheckIndex < installIndex);
    assert.match(
      buildSteps[installIndex]?.if ?? "",
      /steps\.ecr\.outputs\.exists != 'true'/,
    );
    const buildImagesRun =
      buildSteps.find((step) => step.name?.startsWith("Build and push"))?.run ??
      "";
    assert.match(buildImagesRun, /type=inline/);
    assert.match(buildImagesRun, /type=registry,ref=\$repo:\$prev_tag/);
    assert.match(buildImagesRun, /--provenance=false --sbom=false/);
    const join = /** @type {{ id?: string; run?: string }[]} */ (
      wf.jobs.deploy.steps
    ).find((step) => step.id === "push");
    assert.match(
      join?.run ?? "",
      /imagetools create -t "\$repo:\$REF" "\$repo:\$REF-arm64" "\$repo:\$REF-amd64"/,
    );
    assert.match(join?.run ?? "", /\*amd64\* && "\$platforms" == \*arm64\*/);
    const websiteSteps =
      /** @type {{ uses?: string; with?: { path?: string } }[]} */ (
        wf.jobs.website.steps
      );
    assert.ok(
      websiteSteps.some((s) =>
        String(s.with?.path ?? "").includes("pnpm/store"),
      ),
    );
    assert.ok(
      websiteSteps.some((s) =>
        String(s.with?.path ?? "").includes("ms-playwright"),
      ),
    );
  });

  test("the deploy runs the app's provenance script where the app builds it (RRDPLAT-118, v0.1.0 UAT deploy)", () => {
    // buildproveship builds it at .build/portal/apps/local-stack/provenance.js (its Dockerfile verifies with the same
    // path); the old .build/portal/local-stack path made the first UAT deploy fail with MODULE_NOT_FOUND.
    const run = /** @type {{ run?: string }[]} */ (
      workflow("reusable-buildproveship-deploy").jobs.build.steps
    )
      .map((step) => step.run ?? "")
      .join("\n");
    assert.match(
      run,
      /node \.build\/portal\/apps\/local-stack\/provenance\.js --prepare/,
    );
    assert.doesNotMatch(run, /\.build\/portal\/local-stack\//);
  });

  test("the deploy waits for the server's command to end, not for the AWS CLI waiter's 100 seconds (RRDPLAT-118)", () => {
    const start = /** @type {{ name?: string; run?: string }[]} */ (
      workflow("reusable-buildproveship-deploy").jobs.deploy.steps
    ).find((step) => step.name === "Start the stack on the server");
    assert.doesNotMatch(start?.run ?? "", /aws ssm wait command-executed/);
    assert.match(start?.run ?? "", /InProgress/);
  });

  test("the deploy checks the sign-in setup before it starts the stack (RRDPLAT-197)", () => {
    const steps = /** @type {{ name?: string; run?: string }[]} */ (
      workflow("reusable-buildproveship-deploy").jobs.deploy.steps
    );
    const names = steps.map((step) => step.name);
    const check = names.indexOf("Check the sign-in setup");
    assert.ok(check > names.indexOf("Sign in to AWS (OIDC)"));
    assert.ok(check < names.indexOf("Start the stack on the server"));
    assert.match(steps[check]?.run ?? "", /scripts\/check-sign-in-setup\.sh/);
  });

  test("after the stack starts, the deploy checks the website's public pages with the app's own script at the release tag (RRDSCRUM-1132)", () => {
    const wf = workflow("reusable-buildproveship-deploy");
    const job =
      /** @type {{ needs?: string; environment?: string; steps: { name?: string; run?: string; with?: Record<string, string> }[] }} */ (
        wf.jobs.website
      );
    assert.equal(job.needs, "deploy");
    const checkout = job.steps.find(
      (step) => step.with?.repository === "buildproveship/buildproveship",
    );
    assert.equal(checkout?.with?.ref, "refs/tags/${{ inputs.version }}");
    const check = job.steps.find(
      (step) => step.name === "Check the public pages",
    );
    assert.match(check?.run ?? "", /BPS_PUBLIC_ORIGIN/);
    assert.match(check?.run ?? "", /npm run smoke:website -- "\$origin"/);
  });

  test("the deploy ships the stack's three settings files with the Compose files (RRDPLAT-118)", () => {
    const steps =
      /** @type {{ name?: string; run?: string; with?: Record<string, string> }[]} */ (
        workflow("reusable-buildproveship-deploy").jobs.deploy.steps
      );
    const start = steps.find(
      (step) => step.name === "Start the stack on the server",
    );
    assert.match(
      start?.run ?? "",
      /settings\/\$ENVIRONMENT\/central\.json" "\$dir\/settings\/\$ENVIRONMENT\/tdm\.json"/,
    );
    assert.match(
      start?.run ?? "",
      /app\/config\/features\.\$ENVIRONMENT\.json" "\$dir\/config\/features\.json"/,
    );
    assert.match(
      start?.run ?? "",
      /compose\.initialize\.yaml stack\.env config \|/,
    );
    assert.ok(
      steps.some(
        (step) =>
          step.with?.ref === "refs/tags/${{ inputs.version }}" &&
          step.with?.["sparse-checkout"] === "config",
      ),
    );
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
      // Terraform's group is the root, known only after the route job reads it (from the approval issue when approved).
      const concurrency = wf.concurrency ?? wf.jobs.terraform.concurrency;
      assert.equal(concurrency["cancel-in-progress"], false);
      assert.equal(wf.permissions["id-token"], "write");
    }
  });

  // RRDPLAT-194 (Rahul, 5 Dec 2026): a plan the caller's plan-risk script calls safe applies with no issue; any other
  // verdict, an error included, still asks the owner, and an unchecked plan never applies.
  test("a Terraform apply skips the owner only when the plan-risk script says safe", () => {
    /** @type {{ name?: string, id?: string, if?: string, run?: string }[]} */
    const steps = workflow("reusable-terraform").jobs.terraform.steps;
    const riskIndex = steps.findIndex((s) => s.id === "risk");
    const riskRun = String(steps[riskIndex]?.run);
    assert.ok(riskRun.includes("scripts/terraform-plan-risk.sh"));
    assert.match(
      riskRun,
      /safe=\$\(\[\[ "\$code" == 0 \]\]/,
      "only exit 0 is safe",
    );
    const ask = steps.find((s) => s.name === "Ask the owner");
    assert.match(String(ask?.if), /steps\.risk\.outputs\.safe != 'true'/);
    const applyIndex = steps.findIndex((s) => s.name === "Apply");
    const condition = String(steps[applyIndex]?.if).replace(/\s+/g, " ");
    assert.match(condition, /inputs\.action == 'approved'/);
    assert.match(
      condition,
      /inputs\.action == 'apply' && steps\.risk\.outputs\.safe == 'true'/,
    );
    assert.ok(riskIndex >= 0 && riskIndex < applyIndex);
  });

  // RRDPLAT-118 (owner, 5 Dec 2026): two 30-minute polling windows passed unseen. An apply now opens an issue and ends;
  // the approver's own comment starts the apply, which re-plans and applies only the plan he approved.
  test("a Terraform apply never waits on a runner, and only the approver's own approve starts it", () => {
    const wf = workflow("reusable-terraform");
    const text = JSON.stringify(wf);
    assert.ok(!text.includes("owner-approval.sh"), "no polling approval step");
    assert.ok(wf.jobs.terraform["timeout-minutes"] <= 25);
    const steps = wf.jobs.terraform.steps.map(
      (/** @type {{ name?: string }} */ s) => s.name,
    );
    assert.ok(
      steps.includes("Ask the owner") &&
        steps.includes("Same plan as approved"),
    );
    const check = wf.jobs.route.steps.find(
      (/** @type {{ name?: string }} */ s) =>
        s.name === "The approver approved",
    );
    assert.match(check.env.VIA_APP, /performed_via_github_app/);
    assert.match(check.env.COMMENTER, /comment\.user\.login/);
    const caller = parse(
      readFileSync(
        new URL("../templates/workflows/terraform.yml", import.meta.url),
        "utf8",
      ),
    );
    assert.deepEqual(caller.on.issue_comment.types, ["created"]);
    const condition = caller.jobs.terraform.if;
    for (const part of [
      "github.event.comment.user.login == vars.APPROVER",
      "github.event.comment.performed_via_github_app == null",
      "github.event.issue.user.login == 'github-actions[bot]'",
    ]) {
      assert.ok(condition.includes(part), part);
    }
  });

  test("the deploy callers pass every input and every secret of the reusable workflow, secrets by name", () => {
    for (const [
      template,
      name,
      options,
    ] of /** @type {[string, string, { someInputs?: boolean }?][]} */ ([
      ["buildproveship-deploy", "reusable-buildproveship-deploy"],
      ["terraform", "reusable-terraform"],
      ["production-users", "reusable-production-users"],
      ["deploy-pages", "reusable-deploy-pages", { someInputs: true }],
      [
        "buildproveship-release",
        "reusable-buildproveship-release",
        { someInputs: true },
      ],
    ])) {
      const caller = parse(
        readFileSync(
          new URL(`../templates/workflows/${template}.yml`, import.meta.url),
          "utf8",
        ),
      );
      const [job] = Object.values(
        /** @type {Record<string, { with: object, secrets?: Record<string, string> | string }>} */ (
          caller.jobs
        ),
      );
      if (!options?.someInputs) {
        assert.deepEqual(
          Object.keys(job.with).sort(),
          Object.keys(workflow(name).on.workflow_call.inputs).sort(),
        );
      }
      // `secrets: inherit` passes nothing to a workflow in another organization (4 Dec 2026: the UAT Terraform run
      // got an empty SOURCE_APP_ID), and every caller is in another organization than this repository.
      const declared = Object.keys(
        workflow(name).on.workflow_call.secrets ?? {},
      ).sort();
      assert.notEqual(job.secrets, "inherit", template);
      assert.deepEqual(
        Object.keys(job.secrets ?? {}).sort(),
        declared,
        template,
      );
      for (const [key, value] of Object.entries(job.secrets ?? {})) {
        assert.equal(value, `\${{ secrets.${key} }}`, template);
      }
      if (!options?.someInputs) {
        // Inputs filled from the event rather than the run form (Terraform's approval_issue) are left out.
        assert.deepEqual(
          Object.keys(caller.on.workflow_dispatch.inputs).sort(),
          Object.entries(job.with)
            .filter(([, value]) => String(value).includes("inputs."))
            .map(([key]) => key)
            .sort(),
        );
      }
    }
  });
});
