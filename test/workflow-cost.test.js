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
concurrency:
  group: pr-\${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  a:
    if: \${{ !github.event.pull_request.draft }}
    runs-on: ubuntu-24.04
    timeout-minutes: 10
`;

test("a lean workflow passes", () => {
  assert.deepEqual(findCostProblems("ok.yml", ok), []);
});

test("the approved Arm runner passes; any other Arm label is still costly", () => {
  assert.deepEqual(
    findCostProblems("arm.yml", ok.replace("ubuntu-24.04", "ubuntu-24.04-arm")),
    [],
  );
  assert.match(
    findCostProblems(
      "arm.yml",
      ok.replace("ubuntu-24.04", "ubuntu-22.04-arm"),
    ).join("\n"),
    /costly hosted runner/,
  );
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
      ok.replace(
        "  pull_request:",
        "  push:\n    branches: [main]\n  pull_request:",
      ),
      /both run the checks/,
    ],
    [
      ok.replace("    if: ${{ !github.event.pull_request.draft }}\n", ""),
      /does not skip drafts/,
    ],
    [
      ok.replace(
        "concurrency:\n  group: pr-${{ github.event.pull_request.number }}\n  cancel-in-progress: true\n",
        "",
      ),
      /needs concurrency with cancel-in-progress/,
    ],
    [
      ok.replace(
        "  pull_request:\n",
        "  pull_request:\n    types: [opened, synchronize]\n",
      ),
      /omits ready_for_review/,
    ],
    [
      `${ok}    steps:\n      - uses: actions/cache@v4\n        with:\n          path: ~/.local/share/pnpm/store\n          key: store-\${{ github.sha }}\n      - run: pnpm install --frozen-lockfile\n`,
      /per-commit\/per-run key/,
    ],
    [
      `${ok}    steps:\n      - uses: actions/setup-node@v4\n        with:\n          package-manager-cache: false\n      - run: npm ci\n`,
      /without package-manager caching/,
    ],
    [
      "on:\n  workflow_dispatch:\njobs:\n  deploy:\n    uses: pamirascent/code-governance/.github/workflows/reusable-deploy-pages.yml@abc\n    secrets: inherit\n",
      /cross-org workflow/,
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
    "on: pull_request\nconcurrency:\n  group: pr-1\n  cancel-in-progress: true\njobs:\n  ci:\n    uses: o/r/.github/workflows/x.yml@abc\n";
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

test("a schedule is refused unless the file is on the allowlist; an allowlisted one still may not run daily", () => {
  const cron = (/** @type {string} */ expr) =>
    `on:\n  schedule:\n    - cron: "${expr}"\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - run: echo hi\n`;
  assert.match(
    findCostProblems("w.yml", cron("0 18 * * 0"))[0] ?? "",
    /schedule triggers are not allowed/,
  );
  assert.deepEqual(
    findCostProblems("secret-expiry.yml", cron("0 18 * * 1")),
    [],
  );
  assert.match(
    findCostProblems("secret-expiry.yml", cron("0 18 * * *"))[0] ?? "",
    /more than weekly/,
  );
});

test("an E2E workflow on push or pull_request is refused; workflow_dispatch is fine", () => {
  const e2e = (/** @type {string} */ on) =>
    `name: Full E2E\non:\n  ${on}:\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 30\n    steps:\n      - run: npm run check:full\n`;
  assert.match(
    findCostProblems("e2e.yml", e2e("pull_request")).join("\n"),
    /E2E workflow must not run on push or pull_request/,
  );
  assert.match(
    findCostProblems("e2e.yml", e2e("push")).join("\n"),
    /E2E workflow must not run on push or pull_request/,
  );
  assert.match(
    findCostProblems(
      "e2e-release-gate.yml",
      `name: Full E2E release gate\non:\n  push:\n    branches: [main]\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 30\n    steps:\n      - run: npm run check:full\n`,
    ).join("\n"),
    /E2E workflow must not run on push or pull_request/,
  );
  assert.deepEqual(
    findCostProblems(
      "e2e-release-gate.yml",
      `name: Full E2E release gate\non:\n  workflow_dispatch:\n  push:\n    tags: ["v*"]\n    branches: ["release/*"]\n  schedule:\n    - cron: "0 19 * * *"\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 30\n    steps:\n      - run: npm run test:e2e:full\n`,
    ),
    [],
  );
  assert.deepEqual(findCostProblems("e2e.yml", e2e("workflow_dispatch")), []);
});
