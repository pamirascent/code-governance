// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: automated guardrails for Nov 2026 "defects we don't create" gaps (RRDPLAT-323).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check, findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const defectRuleSet = new Set([
  "ts-nocheck",
  "unexplained-any",
  "python-suppression-without-reason",
  "e2e-test-classification",
  "component-test-realtime-wait",
]);

/** @param {Record<string, string>} files */
async function hits(files) {
  return (await findAll(await repo(files)))
    .filter((f) => defectRuleSet.has(f.rule))
    .map((f) => `${f.rule} ${f.path}:${String(f.line)}`);
}

describe("Nov 2026 defect-prevention rules (RRDPLAT-323)", () => {
  test("ts-nocheck flags directive comments while ignoring string literals and prose comments", async () => {
    assert.deepEqual(
      await hits({
        "src/msg.ts":
          '// `@ts-nocheck` is banned here.\nexport const note = "Mention @ts-nocheck in prose";\n',
        "src/bad.ts": "// @ts-nocheck\nexport const x = 1;\n",
      }),
      ["ts-nocheck src/bad.ts:1"],
    );
  });

  test("unexplained-any flags bare any types and allows explained same-line or line-above reasons and .d.ts", async () => {
    const anyType = ["a", "n", "y"].join("");
    assert.deepEqual(
      await hits({
        "src/types.d.ts": `export declare const d: ${anyType};\n`,
        "src/strings.ts": `export const s = "tree digest: ${anyType} entry";\n`,
        "src/explained.ts":
          [
            `export const ok1: ${anyType} = 1; // required by third-party callback signature`,
            "// external JSON schema payload verified by Ajv at runtime",
            `export function ok2(v: unknown) { return v as ${anyType}; }`,
          ].join("\n") + "\n",
        "src/bad.ts":
          [
            `export function f(x: ${anyType}) {`,
            `  return x as ${anyType};`,
            "}",
          ].join("\n") + "\n",
      }),
      ["unexplained-any src/bad.ts:1", "unexplained-any src/bad.ts:2"],
    );
  });

  test("python-suppression-without-reason flags bare # type: ignore and # noqa and allows explained ones", async () => {
    assert.deepEqual(
      await hits({
        "src/ok.py":
          [
            "x = foo()  # type: ignore[attr-defined] -- third-party stub omits property",
            "# generated client skips line wrapping",
            "y = 'long'  # noqa: E501",
            "z = bar()  # noqa -- dynamic plugin hook",
          ].join("\n") + "\n",
        "src/bad.py":
          [
            "a = foo()  # type: ignore",
            "b = bar()  # type: ignore[misc]",
            "c = baz()  # noqa: E501",
          ].join("\n") + "\n",
      }),
      [
        "python-suppression-without-reason src/bad.py:1",
        "python-suppression-without-reason src/bad.py:2",
        "python-suppression-without-reason src/bad.py:3",
      ],
    );
  });

  test("e2e-test-classification enforces e2e headers on *.e2e.test.* files", async () => {
    assert.deepEqual(
      (
        await hits({
          "tests/ok.e2e.test.ts":
            "// Test classification: e2e\n// Scope: replaces old integration flow\nimport { test } from 'node:test';\ntest('ok', () => {});\n",
          "tests/non-canonical-runs.e2e.test.ts":
            "// Runs: e2e\nimport { test } from 'node:test';\ntest('non-canonical', () => {});\n",
          "tests/non-canonical-short.e2e.test.ts":
            "// Classification: e2e\nimport { test } from 'node:test';\ntest('non-canonical', () => {});\n",
          "tests/ok.integration.test.ts":
            "// Test classification: integration\nimport { test } from 'node:test';\n",
          "tests/empty.e2e.test.ts": "",
          "tests/bad-integration.e2e.test.ts":
            "// Test classification: integration\nimport { test } from 'node:test';\n",
          "tests/bad-unit.e2e.test.ts":
            "// Test classification: unit\nimport { test } from 'node:test';\n",
          "tests/bad-runs.e2e.test.ts":
            "// Runs: integration\nimport { test } from 'node:test';\n",
          "tests/mixed.e2e.test.ts":
            "// Test classification: e2e | integration\nimport { test } from 'node:test';\n",
          "tests/semicolon-mixed.e2e.test.ts":
            "// Test classification: e2e; integration\nimport { test } from 'node:test';\n",
          "tests/missing.e2e.test.ts":
            "import { test } from 'node:test';\ntest('x', () => {});\n",
        })
      ).sort(),
      [
        "e2e-test-classification tests/bad-integration.e2e.test.ts:1",
        "e2e-test-classification tests/bad-runs.e2e.test.ts:1",
        "e2e-test-classification tests/bad-unit.e2e.test.ts:1",
        "e2e-test-classification tests/missing.e2e.test.ts:1",
        "e2e-test-classification tests/mixed.e2e.test.ts:1",
        "e2e-test-classification tests/non-canonical-runs.e2e.test.ts:1",
        "e2e-test-classification tests/non-canonical-short.e2e.test.ts:1",
        "e2e-test-classification tests/semicolon-mixed.e2e.test.ts:1",
      ],
    );
  });

  test("component-test-realtime-wait bans setTimeout and sleep in *.component.test.* while ignoring comments and strings", async () => {
    assert.deepEqual(
      (
        await hits({
          "web/tests/ok.component.test.tsx":
            [
              "// Avoid setTimeout and sleep in component tests.",
              'const note = "setTimeout and sleep are forbidden";',
              'vi.spyOn(globalThis, "setTimeout");',
              "vi.useFakeTimers();",
              "vi.advanceTimersByTime(500);",
            ].join("\n") + "\n",
          "web/tests/other.integration.test.ts": "setTimeout(() => {}, 10);\n",
          "web/tests/bad.component.test.tsx":
            [
              'import { setTimeout as delay } from "node:timers/promises";',
              'import { setTimeout as syncWait } from "node:timers";',
              "async function run() {",
              "  await new Promise((resolve) => setTimeout(resolve, 10));",
              "  await sleep(25);",
              "  globalThis.setTimeout(() => {}, 50);",
              "  await delay(15);",
              "  await new Promise((resolve) => syncWait(resolve, 10));",
              "}",
            ].join("\n") + "\n",
        })
      ).sort(),
      [
        "component-test-realtime-wait web/tests/bad.component.test.tsx:4",
        "component-test-realtime-wait web/tests/bad.component.test.tsx:5",
        "component-test-realtime-wait web/tests/bad.component.test.tsx:6",
        "component-test-realtime-wait web/tests/bad.component.test.tsx:7",
        "component-test-realtime-wait web/tests/bad.component.test.tsx:8",
      ],
    );
  });

  test("e2e-test-classification and component-test-realtime-wait default to warning and respect enforce", async () => {
    const warnRoot = await repo({
      ".npmrc": "ignore-scripts=true\n",
      "package.json": JSON.stringify({
        scripts: {
          test: "node --test --test-concurrency=4 tests/*.e2e.test.ts web/tests/*.component.test.tsx",
        },
      }),
      "tests/missing.e2e.test.ts": "import { test } from 'node:test';\n",
      "web/tests/bad.component.test.tsx": "setTimeout(() => {}, 10);\n",
    });
    const findings = await findAll(warnRoot);
    assert.equal(
      findings.find((f) => f.rule === "e2e-test-classification")?.severity,
      "warning",
    );
    assert.equal(
      findings.find((f) => f.rule === "component-test-realtime-wait")?.severity,
      "warning",
    );
    assert.equal(await check(warnRoot, { staticOnly: true }), 0);

    const errRoot = await repo({
      "buildproveship-guardrails.json": JSON.stringify({
        enforce: ["e2e-test-classification", "component-test-realtime-wait"],
      }),
      "package.json": JSON.stringify({
        scripts: {
          test: "node --test --test-concurrency=4 tests/*.e2e.test.ts",
        },
      }),
      "tests/missing.e2e.test.ts": "import { test } from 'node:test';\n",
    });
    assert.equal(
      (await findAll(errRoot)).find((f) => f.rule === "e2e-test-classification")
        ?.severity,
      undefined,
    );
    assert.equal(await check(errRoot, { staticOnly: true }), 1);
  });
});
