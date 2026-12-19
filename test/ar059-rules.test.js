// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: RRDPLAT-689 AR-059 Scope 1 hard-fail guardrail rules and operational Semgrep rules on synthetic fixtures and repo config.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyAllowlist, findAll, loadConfig } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const pinSha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const priorAwsRegion = ["ap", "south", "1"].join("-");
const rootDir = join(import.meta.dirname, "..");

/**
 * @param {Record<string, string>} files
 * @param {string} rule
 */
async function ruleHits(files, rule) {
  const root = await repo({
    ".npmrc": "ignore-scripts=true\n",
    ...files,
  });
  return (await findAll(root)).filter((f) => f.rule === rule);
}

test("npmrc-missing-ignore-scripts enforces root .npmrc ignore-scripts=true", async () => {
  const missingRoot = await repo({ "package.json": "{}" });
  const missing = (await findAll(missingRoot)).filter(
    (f) => f.rule === "npmrc-missing-ignore-scripts",
  );
  assert.equal(missing.length, 1);
  assert.equal(missing[0]?.path, "package.json");
  assert.equal(missing[0]?.severity, undefined);

  const disabledRoot = await repo({
    "package.json": "{}",
    ".npmrc": "ignore-scripts=false\n",
  });
  const disabled = (await findAll(disabledRoot)).filter(
    (f) => f.rule === "npmrc-missing-ignore-scripts",
  );
  assert.equal(disabled.length, 1);
  assert.equal(disabled[0]?.path, ".npmrc");
  assert.equal(disabled[0]?.line, 1);

  const omittedKeyRoot = await repo({
    "package.json": "{}",
    ".npmrc": "@pamirascent:registry=https://registry.npmjs.org\n",
  });
  assert.equal(
    (await findAll(omittedKeyRoot)).filter(
      (f) => f.rule === "npmrc-missing-ignore-scripts",
    ).length,
    1,
  );

  assert.deepEqual(
    await ruleHits({ "package.json": "{}" }, "npmrc-missing-ignore-scripts"),
    [],
  );

  const subMissing = await repo({ "apps/web/package.json": "{}" });
  assert.equal(
    (await findAll(subMissing)).filter(
      (f) => f.rule === "npmrc-missing-ignore-scripts",
    ).length,
    1,
  );
  const subOverride = await ruleHits(
    { "package.json": "{}", "apps/web/.npmrc": "ignore-scripts=false\n" },
    "npmrc-missing-ignore-scripts",
  );
  assert.equal(subOverride[0]?.path, "apps/web/.npmrc");
});

test("workflow-unpinned-privileged-action requires 40-char SHAs on id-token/packages write jobs", async () => {
  const badWf = [
    "on: workflow_dispatch",
    "jobs:",
    "  deploy:",
    "    permissions:",
    "      id-token: write",
    `    uses: pamirascent/code-governance/.github/workflows/reusable-terraform.yml@v14.36.0`,
    "  pkg:",
    "    permissions:",
    "      packages: write",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "  safe_override:",
    "    permissions:",
    "      contents: read",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "",
  ].join("\n");
  const hits = await ruleHits(
    { ".github/workflows/bad.yml": badWf },
    "workflow-unpinned-privileged-action",
  );
  assert.equal(hits.length, 2);
  assert.equal(hits[0]?.severity, undefined);

  const goodWf = [
    "on: workflow_dispatch",
    "permissions:",
    "  id-token: write",
    "jobs:",
    "  deploy:",
    "    steps:",
    `      - uses: actions/checkout@${pinSha} # v7.0.1`,
    `      - uses: docker://alpine@sha256:${"a".repeat(64)}`,
    "      - uses: ./.github/actions/local-helper",
    "  safe_override:",
    "    permissions:",
    "      contents: read",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "",
  ].join("\n");
  assert.deepEqual(
    await ruleHits(
      { ".github/workflows/good.yml": goodWf },
      "workflow-unpinned-privileged-action",
    ),
    [],
  );
});

test("retired-aws-region hard-fails in live workflows/Terraform/settings/Cognito/AZs and respects comments and tests", async () => {
  const hits = await ruleHits(
    {
      ".github/workflows/deploy.yml": `env:\n  AWS_REGION: ${priorAwsRegion}\n  SAFE: us-east-1 # retired ${priorAwsRegion}\n`,
      "infra/main.tf": `default = "${priorAwsRegion}"\n# comment mentions ${priorAwsRegion}\n`,
      "infra/templates/stack.yaml": `region: ${priorAwsRegion}\n`,
      "buildproveship/hosted/settings/uat/tdm.json": `{"region":"${priorAwsRegion}","pool":"${priorAwsRegion}_ppHt6sGLa"}\n`,
      "src/app.ts": `/* inline */ export const az = "${priorAwsRegion}a";\n/*\n${priorAwsRegion}\n*/\nexport const ok = "${priorAwsRegion}0"; // ${priorAwsRegion}\n`,
      "infra/main.tftest.hcl": `assert { condition = "${priorAwsRegion}" == "${priorAwsRegion}" }\n`,
      "docs/history.md": `Historical note about ${priorAwsRegion}\n`,
    },
    "retired-aws-region",
  );
  assert.deepEqual(hits.map((h) => `${h.path}:${String(h.line)}`).sort(), [
    ".github/workflows/deploy.yml:2",
    "buildproveship/hosted/settings/uat/tdm.json:1",
    "infra/main.tf:1",
    "infra/templates/stack.yaml:1",
    "src/app.ts:1",
  ]);
  assert.equal(hits[0]?.severity, undefined);

  assert.deepEqual(
    await ruleHits(
      {
        ".github/workflows/deploy.yml": "env:\n  AWS_REGION: us-east-1\n",
        "infra/main.tf": 'default = "us-east-1"\n',
      },
      "retired-aws-region",
    ),
    [],
  );
});

test("pnpm-duplicate-package-lock, duplicate-claude-skills, and committed-cache-dir hard-fail cleanly", async () => {
  const lockHits = await ruleHits(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "package-lock.json": "{}\n",
    },
    "pnpm-duplicate-package-lock",
  );
  assert.equal(lockHits.length, 1);

  const subLockHits = await ruleHits(
    {
      "apps/web/pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "apps/web/package-lock.json": "{}\n",
    },
    "pnpm-duplicate-package-lock",
  );
  assert.equal(subLockHits[0]?.path, "apps/web/package-lock.json");

  assert.deepEqual(
    await ruleHits(
      { "package-lock.json": "{}\n" },
      "pnpm-duplicate-package-lock",
    ),
    [],
  );

  const claudeRoot = await repo({
    ".npmrc": "ignore-scripts=true\n",
    "skills/team-local/SKILL.md": "canonical\n",
    ".claude/skills/team-local/SKILL.md": "dup\n",
    ".claude/skills/custom-local/SKILL.md": "local\n",
  });
  mkdirSync(join(claudeRoot, ".claude/skills/buildproveship-rules"), {
    recursive: true,
  });
  writeFileSync(
    join(claudeRoot, ".claude/skills/buildproveship-rules/SKILL.md"),
    "dup\n",
  );
  const claudeHits = (await findAll(claudeRoot)).filter(
    (f) => f.rule === "duplicate-claude-skills",
  );
  assert.deepEqual(claudeHits.map((h) => h.path).sort(), [
    ".claude/skills/buildproveship-rules/SKILL.md",
    ".claude/skills/team-local/SKILL.md",
  ]);

  const cacheRoot = await repo({
    ".npmrc": "ignore-scripts=true\n",
    ".cache/state.json": "{}\n",
    ".cache/extra.txt": "x\n",
    "a/.cache/b/.cache/sub.txt": "y\n",
  });
  execFileSync(
    "git",
    [
      "add",
      ".cache/state.json",
      ".cache/extra.txt",
      "a/.cache/b/.cache/sub.txt",
    ],
    { cwd: cacheRoot },
  );
  const cacheHits = (await findAll(cacheRoot)).filter(
    (f) => f.rule === "committed-cache-dir",
  );
  assert.deepEqual(cacheHits.map((h) => h.path).sort(), [".cache", "a/.cache"]);
});

test("repository own AR-059 findings are cleanly scoped and allowlisted", async () => {
  const findings = (await findAll(rootDir)).filter((f) =>
    [
      "npmrc-missing-ignore-scripts",
      "workflow-unpinned-privileged-action",
      "retired-aws-region",
      "pnpm-duplicate-package-lock",
      "duplicate-claude-skills",
      "committed-cache-dir",
    ].includes(f.rule),
  );
  const regionAllow = (loadConfig(rootDir).allow ?? []).filter(
    (entry) => entry.rule === "retired-aws-region",
  );
  const { allowed, reported } = applyAllowlist(findings, regionAllow);
  assert.deepEqual(reported, []);
  assert.equal(allowed, 4);
});

test("operational Semgrep ar059-scope1 rules detect violations and stay clean on compliant files", (t) => {
  const semgrepBin = process.env.G1_SEMGREP;
  if (!semgrepBin) {
    t.skip("G1_SEMGREP is not set");
    return;
  }
  const rulesPath = join(rootDir, "rules/semgrep-operations/ar059-scope1.yaml");
  const base = mkdtempSync(join(tmpdir(), "ar059-semgrep-"));
  /** @param {string} targetDir */
  const scanDir = (targetDir) =>
    JSON.parse(
      execFileSync(
        semgrepBin,
        [
          "scan",
          "--config",
          rulesPath,
          "--json",
          "--metrics=off",
          "--no-git-ignore",
          ".",
        ],
        { cwd: targetDir, encoding: "utf8" },
      ),
    );
  try {
    const bad = join(base, "bad");
    mkdirSync(join(bad, ".github/workflows"), { recursive: true });
    mkdirSync(join(bad, "buildproveship/hosted/settings/uat"), {
      recursive: true,
    });
    mkdirSync(join(bad, "src"), { recursive: true });
    writeFileSync(join(bad, ".npmrc"), "ignore-scripts=\n");
    writeFileSync(
      join(bad, "buildproveship/hosted/settings/uat/central.json"),
      `{"issuer":"https://cognito-idp.${priorAwsRegion}.amazonaws.com/${priorAwsRegion}_ppHt6sGLa"}\n`,
    );
    writeFileSync(
      join(bad, "src/bypass.ts"),
      `/* note */ export const az = "${priorAwsRegion}a";\n`,
    );
    writeFileSync(
      join(bad, ".github/workflows/bad.yml"),
      [
        "on: push",
        "permissions:",
        "  id-token: write",
        "jobs:",
        "  p:",
        "    runs-on: ubuntu-24.04",
        `    env: { R: ${priorAwsRegion} }`,
        "    steps:",
        "      - uses: actions/checkout@v4",
        "  caller:",
        "    permissions:",
        "      packages: write",
        "    uses: pamirascent/code-governance/.github/workflows/reusable-release-npm.yml@v14.36.0",
        "",
      ].join("\n"),
    );
    const badOut = scanDir(bad);
    const ids = new Set(
      badOut.results.map((/** @type {{ check_id: string }} */ r) =>
        r.check_id.split(".").pop(),
      ),
    );
    assert.ok(ids.has("npmrc-ignore-scripts-disabled"));
    assert.ok(ids.has("retired-aws-region-workflow"));
    assert.ok(ids.has("retired-aws-region-runtime"));
    assert.equal(
      badOut.results.filter((/** @type {{ check_id: string }} */ r) =>
        r.check_id.endsWith("retired-aws-region-runtime"),
      ).length,
      2,
    );
    assert.ok(
      ids.has("workflow-unpinned-inherited-uses") &&
        ids.has("workflow-unpinned-job-uses"),
      JSON.stringify(badOut.results),
    );
    assert.equal(
      badOut.results.filter((/** @type {{ check_id: string }} */ r) =>
        r.check_id.includes("workflow-unpinned-"),
      ).length,
      2,
    );

    const good = join(base, "good");
    mkdirSync(join(good, ".github/workflows"), { recursive: true });
    mkdirSync(join(good, "src"), { recursive: true });
    writeFileSync(join(good, ".npmrc"), "ignore-scripts=true\r\n");
    writeFileSync(join(good, "settings.json"), '{"region":"us-east-1"}\n');
    writeFileSync(
      join(good, "src/clean.ts"),
      `export const ok = "us-east-1"; // migrated from ${priorAwsRegion}\n/*\n${priorAwsRegion}\n*/\n`,
    );
    writeFileSync(
      join(good, ".github/workflows/ok.yml"),
      [
        "on: push",
        "permissions:",
        "  id-token: write",
        "jobs:",
        "  p:",
        "    runs-on: ubuntu-24.04",
        `    env: { R: us-east-1 } # retired ${priorAwsRegion}`,
        "    steps:",
        `      - uses: actions/checkout@${pinSha}`,
        `      - uses: docker://alpine@sha256:${"a".repeat(64)}`,
        "      - uses: ./.github/actions/local",
        "  safe_override:",
        "    runs-on: ubuntu-24.04",
        "    permissions:",
        "      contents: read",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "",
      ].join("\n"),
    );
    assert.deepEqual(scanDir(good).results, []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
