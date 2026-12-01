// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the CI-cost guardrails (RRDPLAT-169, RRDPLAT-173) on throwaway git repos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const rules = new Set([
  "tsconfig-copies-base",
  "eslint-many-projects",
  "check-runs-twice",
  "test-concurrency",
  "cache-not-restored",
  "bare-get-by-label",
  "diff-without-merge-base",
  "thin-workflows",
]);

/** @param {Record<string, string>} files */
async function hits(files) {
  return (
    (await findAll(await repo(files)))
      // thin-workflows has its own tests (thin-workflows.test.js); these fixtures use stepped workflows on purpose.
      .filter((f) => rules.has(f.rule) && f.rule !== "thin-workflows")
      .map((f) => `${f.rule} ${f.path}:${String(f.line)}`)
  );
}

const shared = '{ "extends": "@pamirascent/code-governance/tsconfig.json" }';

describe("tsconfig-copies-base", () => {
  test("extending the shared base, directly or through a local file, is clean", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.base.json": `{ "extends": "@pamirascent/code-governance/tsconfig.json", "compilerOptions": { "lib": ["ES2023", "DOM"] } }`,
        "tsconfig.json": `{ "extends": "./tsconfig.base.json", "compilerOptions": { "outDir": "out" } }`,
        "apps/web/tsconfig.json": `{ "extends": "../../tsconfig.base.json", "compilerOptions": { "noEmit": true } }`,
      }),
      [],
    );
  });

  test("a tsconfig with its own strict base fails", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": `{ "compilerOptions": { "target": "ES2022", "strict": true } }`,
      }),
      ["tsconfig-copies-base tsconfig.json:0"],
    );
  });

  test("a local chain that never reaches the shared base fails", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.base.json": `{ "compilerOptions": { "strict": true } }`,
        "tsconfig.json": `{ "extends": "./tsconfig.base.json", "compilerOptions": { "outDir": "out" } }`,
      }),
      [
        "tsconfig-copies-base tsconfig.base.json:0",
        "tsconfig-copies-base tsconfig.json:0",
      ],
    );
  });

  test("restating the shared options while extending it fails", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": `{ "extends": "@pamirascent/code-governance/tsconfig.json", "compilerOptions": { "strict": true, "noUnusedLocals": true, "isolatedModules": true } }`,
      }),
      ["tsconfig-copies-base tsconfig.json:0"],
    );
  });
});

describe("eslint-many-projects", () => {
  test("one project or the project service is clean", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": shared,
        "eslint.config.mts": `export default [buildproveship({ project: ["./tsconfig.json"] })];`,
      }),
      [],
    );
  });

  test("several projects fail, on the line that lists them", async () => {
    assert.deepEqual(
      await hits({
        "tsconfig.json": shared,
        "eslint.config.mts": `import x from "x";\nexport default [x({\n  project: [\n    "./tsconfig.web.json",\n    "./tsconfig.json",\n  ],\n})];`,
      }),
      ["eslint-many-projects eslint.config.mts:3"],
    );
  });
});

describe("check-runs-twice", () => {
  const caller = `name: Pull request\non:\n  pull_request:\njobs:\n  ci:\n    uses: pamirascent/code-governance/.github/workflows/reusable-ci.yml@abc\n`;

  test("a repo workflow that re-runs a shared check fails", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml": caller,
        ".github/workflows/lint.yml": `name: Lint\non:\n  pull_request:\njobs:\n  lint:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: npm ci\n      - run: npm run lint\n      - run: |\n          npx tsc --noEmit\n`,
      }),
      [
        "check-runs-twice .github/workflows/lint.yml:9",
        "check-runs-twice .github/workflows/lint.yml:11",
      ],
    );
  });

  test("other pull-request work and non-PR workflows are fine", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml": caller,
        ".github/workflows/labels.yml": `on:\n  pull_request:\njobs:\n  l:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n`,
        ".github/workflows/nightly.yml": `on:\n  schedule:\n    - cron: "0 3 * * 1"\njobs:\n  n:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: npm run lint\n`,
      }),
      [],
    );
  });

  test("a repo without the shared caller may run its own checks", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/lint.yml": `on:\n  pull_request:\njobs:\n  l:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: npm run lint\n`,
      }),
      [],
    );
  });

  test("a script that lists the same npm step twice fails", async () => {
    assert.deepEqual(
      await hits({
        "package.json": JSON.stringify({
          scripts: {
            check: "npm run typecheck && npm run lint && npm run typecheck",
            ok: "npm run a && npm run b",
          },
        }),
      }),
      ["check-runs-twice package.json:0"],
    );
  });
});

describe("diff-without-merge-base", () => {
  test("a diff from the merge base, and git log over a range, are clean", async () => {
    assert.deepEqual(
      await hits({
        "scripts/verify.sh":
          "changed=$(git diff --name-only origin/main...HEAD)\ngit log --oneline origin/main..HEAD\n",
        "hooks/changed.js":
          'capture("git", ["diff", "--name-only", `${base}...HEAD`]);\n',
      }),
      [],
    );
  });

  test("two tips compared, with two dots or as two refs, fail (RRDPLAT-179)", async () => {
    assert.deepEqual(
      await hits({
        "scripts/verify.sh":
          "changed=$(git diff --name-only --no-renames origin/main HEAD)\nfiles=$(git diff --name-only origin/main..HEAD)\n",
        "hooks/changed.js":
          'capture("git", ["diff", "--name-only", base, "HEAD"]);\ncapture("git", ["diff", `${base}..HEAD`]);\n',
        ".github/workflows/ci.yml":
          "      - run: git diff --name-only origin/${{ github.base_ref }}..HEAD\n",
      }),
      [
        "diff-without-merge-base .github/workflows/ci.yml:1",
        "diff-without-merge-base hooks/changed.js:1",
        "diff-without-merge-base hooks/changed.js:2",
        "diff-without-merge-base scripts/verify.sh:1",
        "diff-without-merge-base scripts/verify.sh:2",
      ],
    );
  });
});

test("every rule ci-rules.js emits can be allowlisted", () => {
  const source = readFileSync(
    new URL("../guardrails/ci-rules.js", import.meta.url),
    "utf8",
  );
  const schema = readFileSync(
    new URL("../guardrails/config.schema.json", import.meta.url),
    "utf8",
  );
  const emitted = [...source.matchAll(/\brule: "([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(emitted), rules);
  for (const rule of emitted) assert.ok(schema.includes(`"${rule}"`), rule);
});

test("hand-written-xml-parser tests lines up to 2,000 characters and skips longer generated ones (RRDPLAT-169)", async () => {
  // buildproveship's generated validators hold a 1.5 MB line; the rule's pattern backtracks on lines like it, so a
  // scan of that repo hung for minutes. A hand-written parser regex is short, so long lines are not tested.
  const hit = "const re = /<item[^>]*>(.*?)<\\/item>/g;";
  const root = await repo({
    "src/short.ts": `${hit}\n`,
    "src/long.ts": `${hit}${" ".repeat(2000)}\n`,
  });
  const found = (await findAll(root)).filter(
    (f) => f.rule === "hand-written-xml-parser",
  );
  assert.deepEqual(
    found.map((f) => `${f.path}:${String(f.line)}`),
    ["src/short.ts:1"],
  );
});

describe("30 Nov 2026 slow-CI and locator guards", () => {
  const caller = `on:\n  pull_request:\njobs:\n  ci:\n    uses: pamirascent/code-governance/.github/workflows/reusable-ci.yml@abc\n`;
  // Built from parts so this file does not match its own rule.
  const lookup = ["getBy", "Label"].join("");

  test("a bare getByLabel for Password, Email or Name fails; exact and other labels pass", async () => {
    assert.deepEqual(
      await hits({
        "e2e/a.spec.ts": `page.${lookup}("Password");\npage.${lookup}('Email', { exact: true });\npage.${lookup}("Name");\npage.${lookup}("Confirm password");\n`,
      }),
      [
        "bare-get-by-label e2e/a.spec.ts:1",
        "bare-get-by-label e2e/a.spec.ts:3",
      ],
    );
  });

  test("node --test needs --test-concurrency", async () => {
    assert.deepEqual(
      await hits({
        "package.json": JSON.stringify({
          scripts: {
            a: "node --test test/*.test.js",
            b: "node --test --test-concurrency=4 test/*.test.js",
          },
        }),
      }),
      ["test-concurrency package.json:0"],
    );
  });

  test("a cache path the shared workflow does not restore fails, unless the caller lists it", async () => {
    const scripts = { lint: "eslint --cache --cache-location .cache/foo ." };
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml": caller,
        "package.json": JSON.stringify({ scripts }),
      }),
      ["cache-not-restored package.json:0"],
    );
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml": `${caller}    with:\n      cache-paths: |\n        .cache/foo\n`,
        "package.json": JSON.stringify({ scripts }),
      }),
      [],
    );
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml": caller,
        "package.json": JSON.stringify({
          scripts: { lint: "eslint --cache --cache-location .cache/eslint ." },
        }),
      }),
      [],
    );
  });
});
