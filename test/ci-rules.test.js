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
  "bare-get-by-label",
  "diff-without-merge-base",
  "thin-workflows",
  "workflow-missing-concurrency",
  "workflow-cross-org-secrets-inherit",
  "workflow-cache-key-sha",
  "workflow-uncached-install",
]);

const extraRules = new Set([
  "package-manager-pin",
  "workflow-missing-security-scan",
  "workflow-missing-guardrails",
]);

/** @param {Record<string, string>} files @param {Set<string>} [filter] */
async function hits(files, filter = rules) {
  return (
    (await findAll(await repo(files)))
      // thin-workflows has its own tests (thin-workflows.test.js); these fixtures use stepped workflows on purpose.
      .filter((f) => filter.has(f.rule) && f.rule !== "thin-workflows")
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
  test("a script that lists the same npm or pnpm step twice fails", async () => {
    assert.deepEqual(
      await hits({
        "package.json": JSON.stringify({
          scripts: {
            check: "npm run typecheck && npm run lint && npm run typecheck",
            checkPnpm:
              "pnpm run typecheck && pnpm run lint && pnpm run typecheck",
            ok: "pnpm run a && pnpm run b",
          },
        }),
      }),
      ["check-runs-twice package.json:0", "check-runs-twice package.json:0"],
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

test("every rule ci-rules.js and workflow-rules.js emit can be allowlisted", () => {
  const source = [
    readFileSync(new URL("../guardrails/ci-rules.js", import.meta.url), "utf8"),
    readFileSync(
      new URL("../guardrails/workflow-rules.js", import.meta.url),
      "utf8",
    ),
  ].join("\n");
  const schema = readFileSync(
    new URL("../guardrails/config.schema.json", import.meta.url),
    "utf8",
  );
  const emitted = [...source.matchAll(/\brule: "([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(emitted), new Set([...rules, ...extraRules]));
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
});

describe("CI cost guardrails", () => {
  test("workflow-missing-concurrency catches pull_request workflows without cancel-in-progress", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml":
          "on:\n  pull_request:\n    branches: [main]\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo ok\n",
      }),
      ["workflow-missing-concurrency .github/workflows/pr.yml:1"],
    );
  });

  test("workflow-cross-org-secrets-inherit catches secrets: inherit on code-governance callers", async () => {
    assert.deepEqual(
      await hits({
        "package.json": JSON.stringify({ name: "@buildproveship/ui" }),
        ".github/workflows/deploy.yml":
          "on: workflow_dispatch\njobs:\n  deploy:\n    uses: pamirascent/code-governance/.github/workflows/reusable-deploy-pages.yml@abc\n    secrets: inherit\n",
      }),
      ["workflow-cross-org-secrets-inherit .github/workflows/deploy.yml:5"],
    );
  });

  test("workflow-cache-key-sha catches pnpm store keyed on github.sha", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/pr.yml":
          "on:\n  workflow_dispatch:\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9\n        with:\n          path: ~/.local/share/pnpm/store\n          key: store-${{ github.sha }}\n      - run: pnpm install --frozen-lockfile\n",
      }),
      ["workflow-cache-key-sha .github/workflows/pr.yml:10"],
    );
  });

  test("workflow-uncached-install catches uncached pnpm install / npm ci", async () => {
    assert.deepEqual(
      await hits({
        ".github/workflows/setup.yml":
          "on:\n  workflow_dispatch:\njobs:\n  setup:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1\n        with:\n          package-manager-cache: false\n      - run: pnpm install --frozen-lockfile\n",
      }),
      ["workflow-uncached-install .github/workflows/setup.yml:10"],
    );
  });

  test("package-manager-pin, workflow-missing-security-scan, and workflow-missing-guardrails (RRDPLAT-278)", async () => {
    assert.deepEqual(
      await hits(
        {
          "package.json": JSON.stringify({
            name: "app",
            packageManager: "pnpm@12.28.0",
          }),
          "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
          ".github/workflows/pr.yml":
            "on:\n  pull_request:\n    branches: [main]\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: ./.github/actions/security-scan\n      - run: pnpm run check:guardrails\n",
        },
        extraRules,
      ),
      [],
    );

    assert.deepEqual(
      await hits(
        {
          "package.json": JSON.stringify({ name: "app" }),
          "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
          ".github/workflows/pr.yml":
            "on:\n  pull_request:\n    branches: [main]\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: pnpm test\n",
        },
        extraRules,
      ),
      [
        "package-manager-pin package.json:0",
        "workflow-missing-security-scan .github/workflows/pr.yml:1",
        "workflow-missing-guardrails .github/workflows/pr.yml:1",
      ],
    );

    assert.deepEqual(
      await hits(
        {
          "package.json": JSON.stringify({
            name: "app",
            packageManager: "npm@11.4.2",
          }),
          "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
        },
        extraRules,
      ),
      ["package-manager-pin package.json:0"],
    );

    for (const command of [
      "trivy fs .",
      "semgrep scan --config auto",
      "zizmor .github/workflows",
    ]) {
      assert.deepEqual(
        await hits(
          {
            "package.json": JSON.stringify({
              name: "app",
              packageManager: "pnpm@12.28.0",
            }),
            "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
            ".github/workflows/pr.yml": `on:\n  pull_request:\n    branches: [main]\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: ${command}\n      - run: pnpm run check:guardrails\n`,
          },
          extraRules,
        ),
        [],
        `direct "${command}" step satisfies workflow-missing-security-scan`,
      );
    }

    assert.deepEqual(
      await hits(
        {
          "package.json": JSON.stringify({
            name: "app",
            packageManager: "pnpm@12.28.0",
          }),
          "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
          ".github/workflows/pr.yml":
            "on: pull_request\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: trivy --version\n      - run: semgrep --version\n      - run: gitleaks version\n      - run: zizmor --version\n      - run: pnpm run check-docs\n      - run: pnpm run check:foo\n",
        },
        extraRules,
      ),
      [
        "workflow-missing-security-scan .github/workflows/pr.yml:1",
        "workflow-missing-guardrails .github/workflows/pr.yml:1",
      ],
      "version probes and suffixed check scripts do not satisfy PR gate checks",
    );

    for (const onHeader of ["on: pull_request", "on: [push, pull_request]"]) {
      assert.deepEqual(
        await hits(
          {
            "package.json": JSON.stringify({
              name: "app",
              packageManager: "pnpm@12.28.0",
            }),
            "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
            ".github/workflows/pr.yml": `${onHeader}\njobs:\n  ci:\n    runs-on: ubuntu-24.04\n    steps:\n      - name: trivy\n        run: |\n          # trivy scan\n          # pnpm run check:guardrails\n          echo pnpm run check:guardrails\n          printf "gitleaks\\n"\n`,
          },
          new Set(["workflow-missing-concurrency", ...extraRules]),
        ),
        [
          "workflow-missing-concurrency .github/workflows/pr.yml:1",
          "workflow-missing-security-scan .github/workflows/pr.yml:1",
          "workflow-missing-guardrails .github/workflows/pr.yml:1",
        ],
        `${onHeader} triggers checks and ignores comments, names, and echo/printf`,
      );
    }

    assert.deepEqual(
      await hits(
        {
          "package.json": JSON.stringify({
            name: "app",
            packageManager: "pnpm@12.28.0",
          }),
          "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
          ".github/workflows/pr.yml":
            'on: [pull_request]\nconcurrency:\n  group: pr\n  cancel-in-progress: true\njobs:\n  gate:\n    uses: pamirascent/code-governance/.github/workflows/quality-scan.yml@v14\n  local:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo "starting" && pnpm run check:guardrails\n',
        },
        extraRules,
      ),
      [],
      "reusable workflow job uses and chained run commands satisfy PR gate checks",
    );
  });
});
