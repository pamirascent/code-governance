// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the shipped reusable-ci.yml keeps dependencies and the lint and type-check caches between runs (RRDPLAT-172).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { CACHE_LOCATION } from "../hooks/lint.js";

/** @type {{ jobs: { ci: { steps: { name?: string, uses?: string, with?: Record<string, string> }[] } } }} */
const workflow = parse(
  readFileSync(
    new URL("../.github/workflows/reusable-ci.yml", import.meta.url),
    "utf8",
  ),
);
const steps = workflow.jobs.ci.steps;
const index = (/** @type {string} */ name) =>
  steps.findIndex((step) => step.name === name);

test("npm dependencies are cached on the lockfile by setup-node", () => {
  const setup = steps.find((step) =>
    step.uses?.startsWith("actions/setup-node"),
  );
  assert.equal(setup?.with?.["cache"], "npm");
});

test("the lint and type-check caches are restored before the check and keyed on what invalidates them", () => {
  const restore = steps[index("Restore lint and type-check caches")];
  assert.ok(restore, "step missing");
  assert.ok(
    index("Restore lint and type-check caches") < index("Required check"),
  );
  const paths = (restore.with?.["path"] ?? "").split("\n").filter(Boolean);
  assert.ok(paths.includes(CACHE_LOCATION.replace(/\/$/, "")));
  assert.ok(paths.includes(".cache/tsc"));
  const key = restore.with?.["key"] ?? "";
  for (const input of [
    "package-lock.json",
    "eslint.config.*",
    "tsconfig*.json",
    "steps.node.outputs.node-version",
    "runner.arch",
  ])
    assert.ok(key.includes(input), `key must include ${input}`);
});
