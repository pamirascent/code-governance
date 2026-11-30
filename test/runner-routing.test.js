// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the reusable CI route step's real shell script against stub `gh` output; no GitHub API, runner or AWS.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const ci = parse(
  readFileSync(
    new URL("../.github/workflows/reusable-ci.yml", import.meta.url),
    "utf8",
  ),
);
const script = ci.jobs.route.steps.find(
  (/** @type {{ id?: string }} */ step) => step.id === "pick",
).run;

const routeRunner = parse(
  readFileSync(
    new URL("../.github/workflows/route-runner.yml", import.meta.url),
    "utf8",
  ),
);

test("route-runner.yml routes with exactly the same job as the shared CI", () => {
  assert.deepEqual(routeRunner.jobs.route, ci.jobs.route);
  assert.deepEqual(
    routeRunner.on.workflow_call.outputs["runs-on"].value,
    "${{ jobs.route.outputs.runs-on }}",
  );
  assert.deepEqual(Object.keys(routeRunner.on.workflow_call.inputs), [
    "runner",
    "local-runner",
    "spot-runner",
    "full-suite-paths",
  ]);
});

const runners = (/** @type {object[]} */ list) =>
  JSON.stringify({ runners: list });
const mac = (/** @type {string} */ status, /** @type {boolean} */ busy) => ({
  status,
  busy,
  labels: [{ name: "self-hosted" }, { name: "rr-local" }],
});

/**
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} env
 * @param {string} [ghOutput] what the stub `gh api` prints; omit for a failing gh
 * @param {string[]} [prFiles] the pull request's changed files
 */
function pick(t, env, ghOutput, prFiles = []) {
  const root = mkdtempSync(join(tmpdir(), "route fixture "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The stub answers the pull request's file list (already filtered by --jq) and the runner list.
  const files = `case "$*" in *pulls/*) cat <<'FILES'\n${prFiles.join("\n")}\nFILES\nexit 0 ;; esac\n`;
  writeFileSync(
    join(root, "gh"),
    ghOutput === undefined
      ? `#!/bin/sh\n${files}exit 22\n`
      : `#!/bin/sh\n${files}cat <<'JSON'\n${ghOutput}\nJSON\n`,
  );
  chmodSync(join(root, "gh"), 0o755);
  const output = join(root, "output");
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      PATH: `${root}:${process.env["PATH"]}`,
      GITHUB_OUTPUT: output,
      RUNNER: "auto",
      LOCAL: "rr-local",
      SPOT: "",
      OWNER: "synthetic-org",
      FORK: "false",
      PRIVATE: "true",
      GH_TOKEN: "synthetic-token",
      PR_TOKEN: "synthetic-pr-token",
      REPO: "synthetic-org/synthetic-repo",
      PR: "7",
      FULL_SUITE: "",
      ...env,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const line = readFileSync(output, "utf8").trim();
  return JSON.parse(line.replace("runs-on=", ""));
}

test("a private repo uses the Mac when it is online and idle", (t) => {
  assert.deepEqual(pick(t, {}, runners([mac("online", false)])), ["rr-local"]);
});

test("a busy or offline Mac goes to the spot runner when one is set", (t) => {
  for (const state of [mac("online", true), mac("offline", false)])
    assert.deepEqual(pick(t, { SPOT: "ci-spot" }, runners([state])), [
      "ci-spot",
    ]);
});

test("without a spot runner a busy Mac falls back to hosted ubuntu", (t) => {
  assert.deepEqual(pick(t, {}, runners([mac("online", true)])), [
    "ubuntu-24.04",
  ]);
});

test("an unreadable runner list or a missing token counts as no idle Mac", (t) => {
  assert.deepEqual(pick(t, { SPOT: "ci-spot" }), ["ci-spot"]);
  assert.deepEqual(pick(t, { GH_TOKEN: "" }, runners([mac("online", false)])), [
    "ubuntu-24.04",
  ]);
});

test("fork PRs and public repos never reach the Mac or the spot runner", (t) => {
  const idle = runners([mac("online", false)]);
  assert.deepEqual(pick(t, { FORK: "true", SPOT: "ci-spot" }, idle), [
    "ubuntu-24.04",
  ]);
  assert.deepEqual(pick(t, { PRIVATE: "false", SPOT: "ci-spot" }, idle), [
    "ubuntu-24.04",
  ]);
});

test("a Mac labelled rr-local-paused is skipped, but another idle Mac still takes the job", (t) => {
  const paused = {
    ...mac("online", false),
    labels: [{ name: "rr-local" }, { name: "rr-local-paused" }],
  };
  assert.deepEqual(pick(t, { SPOT: "ci-spot" }, runners([paused])), [
    "ci-spot",
  ]);
  assert.deepEqual(pick(t, {}, runners([paused])), ["ubuntu-24.04"]);
  assert.deepEqual(
    pick(t, { SPOT: "ci-spot" }, runners([paused, mac("online", false)])),
    ["rr-local"],
  );
});

test("a fixed runner is used as given, with no routing", (t) => {
  assert.deepEqual(pick(t, { RUNNER: "custom-runner" }, runners([])), [
    "custom-runner",
  ]);
});

const wholeSuite = String.raw`^(package\.json|package-lock\.json)$`;

test("a whole-suite pull request waits for a busy Mac instead of the spot runner", (t) => {
  assert.deepEqual(
    pick(
      t,
      { SPOT: "ci-spot", FULL_SUITE: wholeSuite },
      runners([mac("online", true)]),
      ["src/a.ts", "package-lock.json"],
    ),
    ["rr-local"],
  );
});

test("a pull request with no whole-suite file still goes to the spot runner when the Mac is busy", (t) => {
  assert.deepEqual(
    pick(
      t,
      { SPOT: "ci-spot", FULL_SUITE: wholeSuite },
      runners([mac("online", true)]),
      ["src/a.ts", "docs/package.json.md"],
    ),
    ["ci-spot"],
  );
});

test("a whole-suite pull request routes as usual when no Mac is online or every Mac is paused", (t) => {
  const paused = {
    ...mac("online", true),
    labels: [{ name: "rr-local" }, { name: "rr-local-paused" }],
  };
  for (const list of [[mac("offline", false)], [paused]])
    assert.deepEqual(
      pick(t, { SPOT: "ci-spot", FULL_SUITE: wholeSuite }, runners(list), [
        "package.json",
      ]),
      ["ci-spot"],
    );
});

test("without full-suite-paths, or outside a pull request, a busy Mac is not waited for", (t) => {
  const busy = runners([mac("online", true)]);
  assert.deepEqual(pick(t, { SPOT: "ci-spot" }, busy, ["package.json"]), [
    "ci-spot",
  ]);
  assert.deepEqual(
    pick(t, { SPOT: "ci-spot", FULL_SUITE: wholeSuite, PR: "" }, busy, [
      "package.json",
    ]),
    ["ci-spot"],
  );
});
