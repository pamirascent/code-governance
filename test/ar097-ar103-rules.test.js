// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Exercise AR-097 to AR-103 guardrail rules (AR-098..AR-101, AR-103) through the public registry and config schema.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAllowlist, findAll, loadConfig } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const pinnedSha = "3d3c42e5aac5ba805825da76410c181273ba90b1";

/**
 * @param {Record<string, string>} files
 * @param {object} [config]
 */
async function scan(files, config = {}) {
  return findAll(
    await repo(
      {
        ...files,
        "buildproveship-guardrails.json": JSON.stringify(config),
      },
      { skill: false },
    ),
  );
}

/**
 * @param {import("../guardrails/shared.js").Finding[]} findings
 * @param {string} rule
 */
function byRule(findings, rule) {
  return findings.filter((f) => f.rule === rule);
}

test("dockerfile-node-heap-floor: passes >= 6144 MB and flags 4096 MB or unset portal tsc heap", async () => {
  const passDocker = [
    "FROM node:24-alpine AS builder",
    'ENV NODE_OPTIONS="--max-old-space-size=6144"',
    "RUN pnpm exec tsc -p tsconfig.portal.json",
  ].join("\n");
  const passInline = [
    "FROM node:24-alpine AS builder",
    "RUN NODE_OPTIONS=--max-old-space-size=8192 pnpm exec tsc -p tsconfig.portal.json",
  ].join("\n");
  const failDockerLow = [
    "FROM node:24-alpine AS builder",
    'ENV NODE_OPTIONS="--max-old-space-size=4096"',
    "RUN pnpm exec tsc -p tsconfig.portal.json",
  ].join("\n");
  const failStageReset = [
    "FROM node:24-alpine AS base",
    'ENV NODE_OPTIONS="--max-old-space-size=8192"',
    "FROM node:24-alpine AS builder",
    "RUN pnpm exec tsc -p tsconfig.portal.json",
  ].join("\n");
  const failPkg = JSON.stringify({
    scripts: { "build:portal": "tsc -p tsconfig.portal.json" },
  });
  const passPkg = JSON.stringify({
    scripts: {
      "build:portal":
        "NODE_OPTIONS=--max-old-space-size=6144 tsc -p tsconfig.portal.json",
    },
  });

  assert.equal(
    byRule(
      await scan({
        "ops/prod/Dockerfile": passDocker,
        "apps/web/Dockerfile": passInline,
        "package.json": passPkg,
      }),
      "dockerfile-node-heap-floor",
    ).length,
    0,
  );

  const lowHits = byRule(
    await scan({ "ops/prod/Dockerfile": failDockerLow }),
    "dockerfile-node-heap-floor",
  );
  assert.ok(lowHits.length >= 1, "expected finding for 4096 MB Dockerfile");

  const resetHits = byRule(
    await scan({ "ops/prod/Dockerfile": failStageReset }),
    "dockerfile-node-heap-floor",
  );
  assert.equal(resetHits.length, 1, "stage reset must require heap per stage");

  const pkgHits = byRule(
    await scan({ "package.json": failPkg }),
    "dockerfile-node-heap-floor",
  );
  assert.equal(pkgHits.length, 1, "expected finding for unheaped portal tsc");
});

test("cutover-probe-origin-verify: allows :33101 loopback and X-Origin-Verify on :3001, flags unauthenticated :3001", async () => {
  const safeSh = [
    "#!/usr/bin/env bash",
    "# curl -sf http://127.0.0.1:3001/api/health/v2",
    "curl -sf http://127.0.0.1:33101/api/health/v2",
    'curl -sf -H "X-Origin-Verify: $ORIGIN_SECRET" \\',
    "  http://127.0.0.1:3001/api/health/v2",
  ].join("\n");
  const badSh = [
    "#!/usr/bin/env bash",
    "curl -sf http://127.0.0.1:3001/api/health/v2",
  ].join("\n");
  const badPy = [
    "import urllib.request",
    "def probe():",
    '    return urllib.request.urlopen("http://127.0.0.1:3001/api/health/v2")',
  ].join("\n");
  const goodPy = [
    "import urllib.request",
    "def probe(token):",
    '    req = urllib.request.Request("http://127.0.0.1:3001/api/health/v2", headers={"X-Origin-Verify": token})',
    "    return urllib.request.urlopen(req)",
  ].join("\n");

  assert.equal(
    byRule(
      await scan({
        "ops/cutover.sh": safeSh,
        "ops/cutover_release.py": goodPy,
      }),
      "cutover-probe-origin-verify",
    ).length,
    0,
  );

  assert.equal(
    byRule(
      await scan({ "ops/cutover.sh": badSh }),
      "cutover-probe-origin-verify",
    ).length,
    1,
  );

  assert.equal(
    byRule(
      await scan({ "ops/cutover_release.py": badPy }),
      "cutover-probe-origin-verify",
    ).length,
    1,
  );
});

test("spending-currency-and-banner-contract: rejects spaced decimals and red banners for Google AI Ultra", async () => {
  const cleanView = [
    "export function SpendingView() {",
    '  const total = "US$1,234.56";',
    '  return <div data-tone="neutral"><span>Google AI Ultra (invoice-backed)</span><span>{total}</span></div>;',
    "}",
  ].join("\n");
  const spacedView = [
    "export function SpendingView() {",
    "  return <span>US$1 . 44</span>;",
    "}",
  ].join("\n");
  const bannerView = [
    "export function SpendingView() {",
    '  return <div role="alert" className="bg-red-500">Google AI Ultra unavailable</div>;',
    "}",
  ].join("\n");

  assert.equal(
    byRule(
      await scan({ "apps/web/src/spending-view.tsx": cleanView }),
      "spending-currency-and-banner-contract",
    ).length,
    0,
  );

  assert.equal(
    byRule(
      await scan({ "apps/web/src/spending-view.tsx": spacedView }),
      "spending-currency-and-banner-contract",
    ).length,
    1,
  );

  assert.equal(
    byRule(
      await scan({ "apps/web/src/spending-view.tsx": bannerView }),
      "spending-currency-and-banner-contract",
    ).length,
    1,
  );
});

test("workflow-uses-sha-and-allowlist: enforces 40-char SHA pinning and org allowlist patterns", async () => {
  const cleanWf = [
    "on: pull_request",
    "jobs:",
    "  ci:",
    "    runs-on: ubuntu-24.04",
    "    steps:",
    "      - uses: ./.github/actions/local-step",
    `      - uses: actions/checkout@${pinnedSha} # v7.0.1`,
    `      - uses: aws-actions/configure-aws-credentials@${pinnedSha} # v6`,
  ].join("\n");
  const unpinnedWf = [
    "on: pull_request",
    "jobs:",
    "  ci:",
    "    runs-on: ubuntu-24.04",
    "    steps:",
    "      - uses: actions/checkout@v7",
  ].join("\n");
  const disallowedWf = [
    "on: pull_request",
    "jobs:",
    "  ci:",
    "    runs-on: ubuntu-24.04",
    "    steps:",
    `      - uses: thirdparty-org/unapproved-action@${pinnedSha}`,
  ].join("\n");

  assert.equal(
    byRule(
      await scan({ ".github/workflows/check.yml": cleanWf }),
      "workflow-uses-sha-and-allowlist",
    ).length,
    0,
  );

  assert.equal(
    byRule(
      await scan({ ".github/workflows/check.yml": unpinnedWf }),
      "workflow-uses-sha-and-allowlist",
    ).length,
    1,
  );

  assert.equal(
    byRule(
      await scan({ ".github/workflows/check.yml": disallowedWf }),
      "workflow-uses-sha-and-allowlist",
    ).length,
    1,
  );

  assert.equal(
    byRule(
      await scan(
        { ".github/workflows/check.yml": disallowedWf },
        { ar097: { allowedWorkflowActions: ["thirdparty-org/*"] } },
      ),
      "workflow-uses-sha-and-allowlist",
    ).length,
    0,
  );
});

test("audit-anti-repeat-section: requires heading plus root-cause, regression test, and AR-xxx guard", async () => {
  const completeAudit = [
    "# Audit Report",
    "",
    "## Anti-Repeat Prevention",
    "- **Root-cause class:** Missing heap limit on portal compile.",
    "- **Regression test added:** test/ar097-ar103-rules.test.js",
    "- **Permanent guard / rule:** AR-098 (dockerfile-node-heap-floor)",
  ].join("\n");
  const missingHeading = "# Audit Report\n\nFixed the typo.\n";
  const incompleteBody = [
    "# Audit Report",
    "",
    "## Anti-Repeat Prevention",
    "- **Root-cause class:** TBD",
    "- **Regression test added:** added later",
  ].join("\n");

  assert.equal(
    byRule(
      await scan({ "codex-outputs/ag-62/audit.md": completeAudit }),
      "audit-anti-repeat-section",
    ).length,
    0,
  );

  assert.equal(
    byRule(
      await scan({ "codex-outputs/ag-62/audit.md": missingHeading }),
      "audit-anti-repeat-section",
    ).length,
    1,
  );

  assert.equal(
    byRule(
      await scan({ "codex-outputs/ag-62/audit.md": incompleteBody }),
      "audit-anti-repeat-section",
    ).length,
    1,
  );
});

test("AR-097..AR-103 rules are allowlistable in config schema", async () => {
  const root = await repo(
    {
      "buildproveship-guardrails.json": JSON.stringify({
        ar097: { allowedWorkflowActions: ["actions/*", "pamirascent/*"] },
        allow: [
          {
            rule: "dockerfile-node-heap-floor",
            path: "ops/prod/Dockerfile",
            reason: "Synthetic test fixture proving schema validation passes.",
          },
          {
            rule: "cutover-probe-origin-verify",
            path: "ops/cutover.sh",
            reason: "Synthetic test fixture proving schema validation passes.",
          },
          {
            rule: "spending-currency-and-banner-contract",
            path: "apps/web/src/spending-view.tsx",
            reason: "Synthetic test fixture proving schema validation passes.",
          },
          {
            rule: "workflow-uses-sha-and-allowlist",
            path: ".github/workflows/check.yml",
            reason: "Synthetic test fixture proving schema validation passes.",
          },
          {
            rule: "audit-anti-repeat-section",
            path: "audit.md",
            reason: "Synthetic test fixture proving schema validation passes.",
          },
        ],
      }),
    },
    { skill: false },
  );
  const config = loadConfig(root);
  const { allowed } = applyAllowlist(
    [
      {
        rule: "dockerfile-node-heap-floor",
        path: "ops/prod/Dockerfile",
        line: 1,
        message: "x",
      },
      {
        rule: "cutover-probe-origin-verify",
        path: "ops/cutover.sh",
        line: 1,
        message: "x",
      },
      {
        rule: "spending-currency-and-banner-contract",
        path: "apps/web/src/spending-view.tsx",
        line: 1,
        message: "x",
      },
      {
        rule: "workflow-uses-sha-and-allowlist",
        path: ".github/workflows/check.yml",
        line: 1,
        message: "x",
      },
      {
        rule: "audit-anti-repeat-section",
        path: "audit.md",
        line: 1,
        message: "x",
      },
    ],
    config.allow ?? [],
  );
  assert.equal(allowed, 5);
});
