// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Reusable security workflow admission, tool integrity and failure policy.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import {
  workflowCacheKeySha,
  workflowCrossOrgSecretsInherit,
  workflowUncachedInstall,
} from "../guardrails/workflow-rules.js";

const path = ".github/workflows/internal-security-scan.yml";
const text = readFileSync(path, "utf8");
const customer = readFileSync(".github/workflows/quality-scan.yml", "utf8");
const workflow = parse(text);
const job = workflow.jobs.scan;
const steps = job.steps;

test("internal admission rejects missing and foreign owner IDs before checkout", () => {
  assert.deepEqual(workflow.on, { workflow_call: null });
  assert.deepEqual(Object.keys(workflow.jobs), ["scan"]);
  assert.equal(job.env.AUDIENCE, "internal");
  assert.equal(steps[0].env.OWNER_ID, "${{ github.repository_owner_id }}");
  assert.equal(steps[0].if, undefined);
  assert.match(steps[1].uses, /^actions\/checkout@/);
  assert.equal(steps[1].with["persist-credentials"], false);
  for (const [owner, audience, status] of [
    ["348130541", "internal", 0],
    ["348130541", "customer", 1],
    ["", "internal", 1],
    ["3481305410", "internal", 1],
  ]) {
    const result = spawnSync("bash", ["-e", "-c", steps[0].run], {
      env: { OWNER_ID: String(owner), AUDIENCE: String(audience) },
    });
    assert.equal(result.status, status);
  }
});

test("customer install and execution always use the permissive license gate", () => {
  assert.doesNotMatch(
    customer,
    /internal|repository_owner|(?:^|[\s"'=])(?:p|r)\//m,
  );
  assert.match(customer, /customerEngineAllowed\(id\)/);
  assert.equal(customer.match(/scanCommand\("customer",/g)?.length, 2);
  assert.equal(customer.match(/scanCommand\(/g)?.length, 2);
  assert.equal(parse(customer).on.workflow_call.inputs.audience, undefined);
});

test("both workflows pin actions and satisfy the shared workflow guards", () => {
  assert.deepEqual(workflow.permissions, {
    contents: "read",
    "security-events": "read",
  });
  assert.equal(job.permissions, undefined);
  assert.doesNotMatch(text, /secrets[.:]|continue-on-error|\|\| true/);
  for (const body of [text, customer]) {
    for (const step of parse(body).jobs.scan.steps) {
      if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[a-f0-9]{40}$/);
    }
    const repo = { paths: [path], tracked: [path], read: () => body };
    for (const guard of [
      workflowCacheKeySha,
      workflowCrossOrgSecretsInherit,
      workflowUncachedInstall,
    ]) {
      assert.deepEqual(guard(repo), []);
    }
  }
  assert.match(steps[2].uses, /^actions\/cache@/);
  assert.equal(steps[2].with.path, "${{ runner.temp }}/pnpm.tgz");
  const setup = steps[3].run;
  assert.match(setup, /curl --disable --globoff --proto '=https'/);
  assert.match(setup, /sha256sum -c -/);
  assert.match(setup, /--require-hashes/);
  assert.match(setup, /! -L source\/pnpm-lock.yaml/);
  assert.equal(setup.match(/\b[a-f0-9]{64}\b/g)?.length, 4);
});

test("each scanner remains blocking and runs after other findings", () => {
  assert.equal(job["timeout-minutes"], 30);
  assert.equal(steps[3].id, "prepare");
  const scans = steps.slice(4);
  assert.equal(scans.length, 4);
  assert.match(scans[0].run, /semgrep" scan --config p\/default .*--error/);
  assert.match(scans[1].run, /trivy" fs .*--exit-code 1 source$/);
  assert.match(scans[2].run, /osv-scanner" scan source -L pnpm-lock.yaml$/);
  assert.match(scans[3].run, /pnpm" audit --prod$/);
  for (const scan of scans) {
    assert.equal(
      scan.if,
      "${{ !cancelled() && steps.prepare.outcome == 'success' }}",
    );
    assert.ok(scan["timeout-minutes"] > 0 && scan["timeout-minutes"] <= 8);
  }
});
