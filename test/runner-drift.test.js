// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the pure comparison in scripts/check-runner-drift.js on a synthetic Lambda configuration; no AWS call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  declaredMax,
  declaredTypes,
  drift,
  liveMax,
  liveTypes,
} from "../scripts/check-runner-drift.js";

const declared = declaredTypes(
  readFileSync("infra/ci-runners/variables.tf", "utf8"),
);
const lambda = (/** @type {string} */ types) =>
  JSON.stringify({ Environment: { Variables: { INSTANCE_TYPES: types } } });

test("the declared default is read from variables.tf", () => {
  assert.ok(declared.length > 0 && declared.every((t) => /\.large$/.test(t)));
});

test("a live Lambda with the declared types is not drift", () => {
  assert.equal(
    drift(declared, liveTypes(lambda(declared.join(",")))),
    undefined,
  );
});

test("a live Lambda with the old 4 GB list is drift", () => {
  assert.match(
    String(drift(declared, liveTypes(lambda("c6a.large,c5a.large")))),
    /run terraform apply/,
  );
});

test("a Lambda without INSTANCE_TYPES fails loudly", () => {
  assert.throws(() => liveTypes("{}"), /INSTANCE_TYPES not set/);
});

test("the scheduled workflow runs the drift script on a schedule", () => {
  const workflow = readFileSync(".github/workflows/infra-drift.yml", "utf8");
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /check-runner-drift\.js/);
});

test("the declared runner cap is compared with RUNNERS_MAXIMUM_COUNT", () => {
  const tf = readFileSync("infra/ci-runners/variables.tf", "utf8");
  const config = (/** @type {string} */ n) =>
    JSON.stringify({
      Environment: { Variables: { RUNNERS_MAXIMUM_COUNT: n } },
    });
  assert.equal(declaredMax(tf), liveMax(config(declaredMax(tf))));
  assert.notEqual(declaredMax(tf), liveMax(config("99")));
  assert.throws(() => liveMax("{}"), /RUNNERS_MAXIMUM_COUNT not set/);
});

test("reusable-ci takes a timeout input and refreshes its caches", () => {
  const ci = readFileSync(".github/workflows/reusable-ci.yml", "utf8");
  assert.match(ci, /timeout-minutes: \$\{\{ inputs\.timeout-minutes \}\}/);
  assert.match(ci, /restore-keys:/);
  assert.match(ci, /-\$\{\{ github\.run_id \}\}/);
});

test("the Renovate preset rebases only on conflict and groups digest pins weekly", () => {
  const preset = JSON.parse(readFileSync("default.json", "utf8"));
  assert.equal(preset.rebaseWhen, "conflicted");
  assert.ok(
    preset.packageRules.some(
      (/** @type {{groupName?: string, schedule?: string[]}} */ r) =>
        r.groupName === "digest pins" && r.schedule?.length,
    ),
  );
});
