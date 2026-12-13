// Classification: integration; synthetic git repo fixtures; Not Reviewed.
// Scope: TypeScript program and memory-budget guardrails (RRDPLAT-150).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const tsRules = new Set([
  "tsconfig-overlap",
  "duplicate-typecheck",
  "generated-ts-in-program",
  "memory-budget",
]);

/** @param {Record<string, string>} files */
async function hits(files) {
  return (await findAll(await repo(files)))
    .filter((f) => tsRules.has(f.rule))
    .map((f) => `${f.rule} ${f.path}:${String(f.line)}`);
}

const baseTs = '{ "extends": "@pamirascent/code-governance/tsconfig.json" }';

describe("TS program & memory guardrails (RRDPLAT-150)", () => {
  test("tsconfig-overlap: disjoint programs pass; overlapping includes fail", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": baseTs,
        "tsconfig.app.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["src/**/*.ts"],
        }),
        "tsconfig.test.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["tests/**/*.ts"],
        }),
        "src/a.ts": "export const a = 1;\n",
        "tests/a.test.ts": "export const t = 1;\n",
      }),
      [],
    );

    assert.deepEqual(
      await hits({
        "tsconfig.json": baseTs,
        "tsconfig.build.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["src/**/*.ts"],
        }),
        "tsconfig.check.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["src/**/*.ts", "tests/**/*.ts"],
        }),
        "src/a.ts": "export const a = 1;\n",
        "tests/a.test.ts": "export const t = 1;\n",
      }),
      ["tsconfig-overlap tsconfig.build.json:0"],
    );
  });

  test("duplicate-typecheck: single type-check per program passes; duplicate tsc runs fail", async () => {
    assert.deepEqual(
      await hits({
        "package.json": JSON.stringify({
          scripts: {
            build: "tsc -p tsconfig.build.json",
            check: "pnpm run build && tsc -p tsconfig.test.json --noEmit",
          },
        }),
      }),
      [],
    );

    const found = await hits({
      "package.json": JSON.stringify({
        scripts: {
          build: "tsc -p tsconfig.build.json",
          typecheck: "pnpm run build && tsc -p tsconfig.build.json --noEmit",
          check: "pnpm run typecheck && tsc -p tsconfig.build.json",
        },
      }),
    });
    assert.deepEqual(found, [
      "duplicate-typecheck package.json:0",
      "duplicate-typecheck package.json:0",
    ]);
  });

  test("generated-ts-in-program: generated .d.ts passes; generated .ts inside a program fails", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": baseTs,
        "tsconfig.app.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["src/**/*.ts"],
        }),
        "src/generated/client.d.ts": "export declare const x: number;\n",
      }),
      [],
    );

    assert.deepEqual(
      await hits({
        "tsconfig.json": baseTs,
        "tsconfig.app.json": JSON.stringify({
          extends: "./tsconfig.json",
          include: ["src/**/*.ts"],
        }),
        "src/generated/client.ts": "export const x = 1;\n",
      }),
      ["generated-ts-in-program src/generated/client.ts:0"],
    );
  });

  test("memory-budget: flags --max-old-space-size above default 4096 MB and respects configured ceiling", async () => {
    const overDefault = {
      "package.json": JSON.stringify({
        scripts: {
          lint: "NODE_OPTIONS=--max-old-space-size=6144 eslint .",
        },
      }),
      ".github/workflows/pr.yml":
        "on: pull_request\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: NODE_OPTIONS='--max-old-space-size 8192' pnpm test\n",
    };
    assert.deepEqual(await hits(overDefault), [
      "memory-budget .github/workflows/pr.yml:6",
      "memory-budget package.json:1",
    ]);

    assert.deepEqual(
      await hits({
        ...overDefault,
        "buildproveship-guardrails.json": JSON.stringify({
          memoryBudget: {
            maxOldSpaceSizeMb: 8192,
            reason: "Large monorepo typecheck benchmark approved by owner",
          },
        }),
      }),
      [],
    );
  });
});
