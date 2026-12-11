// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the six guardrails rules from the 28 Nov 2026 frontend-ui review (RRDPLAT-165) against throwaway git repos: each fails on a known bad input and passes the fixed one; it does not run real consumer repos.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

/** @param {string} rule @param {Record<string, string>} files */
async function hits(rule, files) {
  return (await findAll(await repo(files)))
    .filter((f) => f.rule === rule)
    .map((f) => `${f.path}:${String(f.line)}`);
}

const writer = [
  'import { writeFileSync } from "node:fs";',
  'const check = process.argv.includes("--check");',
  'if (!check) writeFileSync("out.css", "");',
  "",
].join("\n");

describe("28 Nov 2026 review rules", () => {
  test("check-mode-untested: a --check script that writes needs a test that runs it with --check", async () => {
    assert.deepEqual(
      await hits("check-mode-untested", { "scripts/sync-css.mjs": writer }),
      ["scripts/sync-css.mjs:2"],
    );
    assert.deepEqual(
      await hits("check-mode-untested", {
        "scripts/sync-css.mjs": writer,
        "scripts/sync-css.test.mjs":
          'spawnSync("node", ["scripts/sync-css.mjs", "--check"]);\n',
        "package.json": JSON.stringify({
          scripts: { test: "node --test scripts/*.test.mjs" },
        }),
      }),
      [],
    );
  });

  test("unrun-test-file: a test file that no script, include, testDir or node --test run picks up", async () => {
    const files = {
      "package.json": JSON.stringify({
        scripts: { test: "node --test tests/unit/*.test.js" },
      }),
      "tests/unit/a.test.js": "",
      "tests/contact-email.test.mjs": "",
    };
    assert.deepEqual(await hits("unrun-test-file", files), [
      "tests/contact-email.test.mjs:0",
    ]);
    // Compiled tests (dist/tests/*.test.js) cover their TypeScript sources; a Playwright testDir covers its specs.
    assert.deepEqual(
      await hits("unrun-test-file", {
        "package.json": JSON.stringify({
          scripts: {
            test: "npm run build && node --test dist/tests/*.test.js",
            e2e: "playwright test",
          },
        }),
        "tests/a.test.ts": "",
        "playwright.config.ts": 'export default { testDir: "e2e" };\n',
        "e2e/home.spec.ts": "",
      }),
      [],
    );
    assert.deepEqual(
      await hits("unrun-test-file", {
        "package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
        "vitest.config.ts":
          'export default { test: { include: ["src/**/*.test.ts"] } };\n',
        "src/a.test.ts": "",
        "scripts/b.test.ts": "",
      }),
      ["scripts/b.test.ts:0"],
    );
  });

  test("build-prerequisite: a test or preview script over build output builds first", async () => {
    const pkg = (/** @type {Record<string, string>} */ scripts) =>
      JSON.stringify({ scripts: { build: "tsc -p .", ...scripts } }, null, 2);
    assert.deepEqual(
      await hits("build-prerequisite", {
        "package.json": pkg({
          test: "node --test dist/tests/*.test.js",
          preview: "vite preview",
        }),
      }),
      ["package.json:4", "package.json:5"],
    );
    assert.deepEqual(
      await hits("build-prerequisite", {
        "package.json": pkg({
          test: "npm run build && node --test dist/tests/*.test.js",
          testPnpm: "pnpm run build && node --test dist/tests/*.test.js",
          pree2e: "npm run build",
          e2e: "playwright test",
        }),
        "playwright.config.ts":
          'export default { webServer: { command: "npx serve dist" } };\n',
      }),
      [],
    );
    assert.deepEqual(
      await hits("build-prerequisite", {
        "package.json": pkg({ e2e: "playwright test" }),
        "playwright.config.ts":
          'export default { webServer: { command: "npx serve dist" } };\n',
      }),
      ["package.json:4"],
    );
  });

  test("duplicated-long-literal: a string over 80 characters is written once", async () => {
    const csp = `"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'"`;
    assert.deepEqual(
      await hits("duplicated-long-literal", {
        "src/csp.ts": `export const csp = ${csp};\n`,
        "tests/csp.spec.ts": `\nconst expected = ${csp};\n`,
        "tests/fixtures/copy.ts": `export const x = ${csp};\n`,
      }),
      ["tests/csp.spec.ts:2"],
    );
    assert.deepEqual(
      await hits("duplicated-long-literal", {
        "src/csp.ts": `export const csp = ${csp};\n`,
        "tests/csp.spec.ts": 'import { csp } from "../src/csp.ts";\n',
      }),
      [],
    );
  });

  test("broken-markdown-link: relative links resolve, outside code and history", async () => {
    assert.deepEqual(
      await hits("broken-markdown-link", {
        "docs/a.md":
          "[ok](b.md) [dir](../src) [web](https://x.test) [top](#top)\n`[code](nope.md)`\n[bad](preview.html#x)\n",
        "docs/b.md": "",
        "src/x.ts": "",
        "docs/history/old.md": "[gone](gone.md)\n",
        "CHANGELOG.md": "[gone](gone.md)\n",
      }),
      ["docs/a.md:3"],
    );
  });

  test("doc-version-mismatch: versions in Markdown match package.json", async () => {
    const pkg = JSON.stringify({
      name: "@buildproveship/ui-web",
      version: "0.10.2",
      dependencies: { ajv: "^8.20.0" },
    });
    assert.deepEqual(
      await hits("doc-version-mismatch", {
        "package.json": pkg,
        "README.md":
          'npm install @buildproveship/ui-web@^0.9.0\n\n```json\n"ajv": "^7.0.0"\n```\nfine: @buildproveship/ui-web@^0.10.0 ajv@8\n',
        "CHANGELOG.md": "@buildproveship/ui-web@0.1.0\n",
      }),
      ["README.md:1", "README.md:4"],
    );
  });
});
