// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the workflow cost checker on synthetic YAML and on this repo's own workflows; no GitHub API or billing data.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkDirectory,
  findCostProblems,
} from "../scripts/check-workflow-cost.js";

const ok = `on:
  pull_request:
  schedule:
    - cron: "0 18 * * 0"
jobs:
  a:
    if: \${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-24.04
    timeout-minutes: 10
`;

test("a lean workflow passes", () => {
  assert.deepEqual(findCostProblems("ok.yml", ok), []);
});

test("each costly pattern is reported", () => {
  /** @type {[string, RegExp][]} */
  const cases = [
    [ok.replace("ubuntu-24.04", "macos-14"), /costly hosted runner/],
    [
      ok.replace("ubuntu-24.04", "ubuntu-latest-8-cores"),
      /costly hosted runner/,
    ],
    [ok.replace("    timeout-minutes: 10\n", ""), /timeout-minutes/],
    [
      ok.replace("  pull_request:\n", "  push:\n    paths: ['src/**']\n"),
      /branches or tags filter/,
    ],
    [
      ok.replace("  schedule:", "  push:\n    branches: [main]\n  schedule:"),
      /both run the checks/,
    ],
    [ok.replace("0 18 * * 0", "30 18 * * *"), /more than weekly/],
    [
      ok.replace("    if: ${{ !github.event.pull_request.draft }}\n", ""),
      /does not skip drafts/,
    ],
  ];
  for (const [text, message] of cases) {
    assert.match(findCostProblems("bad.yml", text).join("\n"), message);
  }
});

test("self-hosted macOS and reusable-workflow calls are not flagged", () => {
  const selfHosted = ok.replace(
    "ubuntu-24.04",
    "[self-hosted, rr-local, macos]",
  );
  assert.deepEqual(findCostProblems("s.yml", selfHosted), []);
  const call =
    "on: pull_request\njobs:\n  ci:\n    uses: o/r/.github/workflows/x.yml@abc\n";
  assert.deepEqual(findCostProblems("c.yml", call), []);
});

test("this repository's own workflows pass", () => {
  assert.deepEqual(
    checkDirectory(new URL("../.github/workflows", import.meta.url).pathname),
    [],
  );
});

test("a timeout taken from a numeric workflow_call input passes; one without a numeric default fails", () => {
  const wf = (/** @type {string} */ input) =>
    `on:\n  workflow_call:\n    inputs:\n      timeout-minutes:\n${input}\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    timeout-minutes: \${{ inputs.timeout-minutes }}\n    steps:\n      - run: echo hi\n`;
  assert.deepEqual(
    findCostProblems("w.yml", wf("        type: number\n        default: 20")),
    [],
  );
  assert.deepEqual(findCostProblems("w.yml", wf("        type: string")), [
    "w.yml: job ci needs timeout-minutes",
  ]);
});
