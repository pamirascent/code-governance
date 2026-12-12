// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Validates the consolidated reusable quality-scan.yml workflow contract, security boundaries, and cache keys.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const workflowText = readFileSync(
  new URL("../.github/workflows/quality-scan.yml", import.meta.url),
  "utf8",
);
/** @type {Record<string, any>} */
const workflow = parse(workflowText);

test("quality-scan.yml preserves the caller contract and pins code-governance-ref", () => {
  const inputs = workflow.on?.workflow_call?.inputs ?? {};
  for (const name of [
    "enforce",
    "node-version",
    "scanners",
    "code-governance-ref",
    "fail-on-severity",
    "osv-mode",
    "baseline-path",
    "base-ref",
    "coverage-report",
    "eslint-tsconfig",
  ]) {
    assert.ok(Object.hasOwn(inputs, name), `missing input ${name}`);
  }
  assert.equal(inputs["code-governance-ref"].required, true);
  assert.equal(inputs.enforce.default, false);
  assert.equal(inputs["fail-on-severity"].default, "high");
  assert.equal(inputs["osv-mode"].default, "online");
});

test("quality-scan.yml uses contents: read only, no npm cache, and checks out pamirascent/code-governance", () => {
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.ok(!workflowText.includes("NODE_AUTH_TOKEN"));
  assert.ok(!workflowText.includes("packages: read"));
  assert.ok(!workflowText.includes("noisegatemusicstudio/code-quality"));
  assert.ok(
    workflowText.includes("repository: pamirascent/code-governance"),
    "checks out pamirascent/code-governance",
  );
  const steps = workflow.jobs.scan.steps;
  const setupNode = steps.find(
    (/** @type {{ uses?: string }} */ s) =>
      typeof s.uses === "string" && s.uses.startsWith("actions/setup-node@"),
  );
  assert.equal(setupNode.with["package-manager-cache"], false);
  assert.equal(setupNode.with.cache, undefined);
});

test("quality-scan.yml keeps #64 cache correctness and Python-versioned venv keys", () => {
  assert.match(workflowText, /tr -d '\[:space:\]'/);
  assert.match(
    workflowText,
    /Object\.keys\(j\.errors \|\| \{\}\)\.length === 0/,
  );
  assert.match(
    workflowText,
    /cq-semgrep-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-py\$\{\{ steps\.jvm\.outputs\.python \}\}-/,
  );
  assert.match(
    workflowText,
    /cq-yamllint-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-py\$\{\{ steps\.jvm\.outputs\.python \}\}-/,
  );
  assert.match(
    workflowText,
    /cq-engines-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ inputs\.code-governance-ref \}\}-\$\{\{ inputs\.scanners \}\}-\$\{\{ steps\.jvm\.outputs\.swift \}\}/,
  );
});
