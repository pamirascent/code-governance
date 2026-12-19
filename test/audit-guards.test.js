// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: RRDPLAT-156 regression guards — 500-LOC ceiling on decomposed guardrail/scanner modules, schema parity, and test coverage of all emitted rules.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const repoRoot = join(import.meta.dirname, "..");

const decomposedFiles = [
  "guardrails/shared.js",
  "guardrails/rules.js",
  "guardrails/ci-rules.js",
  "guardrails/workflow-rules.js",
  "guardrails/ts-program-rules.js",
  "guardrails/defect-rules.js",
  "guardrails/dependency-rules.js",
  "guardrails/code-pattern-rules.js",
  "guardrails/ci-curl-rule.js",
  "guardrails/ci-curl-scope.js",
  "guardrails/ci-curl-syntax.js",
  "guardrails/review-rules.js",
  "guardrails/ar059-rules.js",
  "guardrails/ar074-ar084-rules.js",
  "guardrails/ar074-ar084-workspace-rules.js",
  "guardrails/ar074-ar084-syntax.js",
  "guardrails/ar074-ar084-campaign.js",
  "guardrails/ar074-ar084-shell.js",
  "guardrails/ar085-ar096-rules.js",
  "guardrails/ar097-ar103-rules.js",
  "guardrails/wave-access.js",
  "guardrails/wave-sql.js",
  "guardrails/unrun-test-rule.js",
  "guardrails/anti-repeat-syntax.js",
  "guardrails/atomic-write-syntax.js",
  "guardrails/skill.js",
  "guardrails/sync-fs.js",
  "src/quality-scan-run.ts",
  "src/quality-scan-install.ts",
  "src/quality-scan-files.ts",
  "src/quality-scan-results.ts",
  "src/quality-scan-engines.ts",
  "src/quality-scan-linters.ts",
];

test("decomposed guardrail and quality-scan-run modules stay at or below 500 LOC (RRDPLAT-156)", () => {
  for (const rel of decomposedFiles) {
    const text = readFileSync(join(repoRoot, rel), "utf8");
    const lines = text.trimEnd().split("\n").length;
    assert.ok(
      lines <= 500,
      `${rel} is ${String(lines)} LOC, exceeding the 500-LOC ratchet`,
    );
  }
});

test("every guardrail rule emitted across guardrails/*.js is allowlistable and tested (RRDPLAT-156)", () => {
  const schema = JSON.parse(
    readFileSync(join(repoRoot, "guardrails/config.schema.json"), "utf8"),
  );
  const schemaRules = new Set(
    schema.properties.allow.items.properties.rule.enum,
  );
  const nonAllowlistable = new Set([
    "skill-drift",
    "unused-allow",
    "community-name",
  ]);

  const guardrailFiles = readdirSync(join(repoRoot, "guardrails")).filter((f) =>
    f.endsWith(".js"),
  );
  /** @type {Set<string>} */
  const emitted = new Set();
  for (const file of guardrailFiles) {
    const source = readFileSync(join(repoRoot, "guardrails", file), "utf8");
    for (const match of source.matchAll(/\brule:\s*"([a-z-]+)"/g)) {
      if (match[1]) emitted.add(match[1]);
    }
  }

  const testFiles = readdirSync(join(repoRoot, "test"))
    .filter((f) => f.endsWith(".test.js"))
    .map((f) => readFileSync(join(repoRoot, "test", f), "utf8"));

  for (const rule of emitted) {
    if (!nonAllowlistable.has(rule)) {
      assert.ok(
        schemaRules.has(rule),
        `emitted rule "${rule}" is missing from guardrails/config.schema.json`,
      );
    }
    assert.ok(
      testFiles.some((txt) => txt.includes(rule)),
      `emitted rule "${rule}" has no referencing test in test/*.test.js`,
    );
  }
});

test("every guardrail rule module imports cleanly in isolation without ESM initialization cycles", () => {
  for (const mod of [
    "guardrails/shared.js",
    "guardrails/ci-rules.js",
    "guardrails/workflow-rules.js",
    "guardrails/dependency-rules.js",
    "guardrails/code-pattern-rules.js",
    "guardrails/ci-curl-rule.js",
    "guardrails/ci-curl-scope.js",
    "guardrails/ci-curl-syntax.js",
    "guardrails/ts-program-rules.js",
    "guardrails/defect-rules.js",
    "guardrails/old-code-rules.js",
    "guardrails/review-rules.js",
    "guardrails/ar059-rules.js",
    "guardrails/ar074-ar084-rules.js",
    "guardrails/ar074-ar084-workspace-rules.js",
    "guardrails/ar074-ar084-syntax.js",
    "guardrails/ar074-ar084-campaign.js",
    "guardrails/ar074-ar084-shell.js",
    "guardrails/ar085-ar096-rules.js",
    "guardrails/ar097-ar103-rules.js",
    "guardrails/wave-access.js",
    "guardrails/wave-sql.js",
    "guardrails/unrun-test-rule.js",
    "guardrails/anti-repeat-syntax.js",
    "guardrails/atomic-write-syntax.js",
    "guardrails/rules.js",
    "guardrails/index.js",
  ]) {
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import("./${mod}");`],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(
      result.status,
      0,
      `importing ${mod} directly failed: ${result.stderr}`,
    );
  }
});
