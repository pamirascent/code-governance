// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the six guardrails rules from the 28 Nov 2026 frontend-ui review (RRDPLAT-165) against throwaway git repos: each fails on a known bad input and passes the fixed one; it does not run real consumer repos.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check, findAll } from "../guardrails/index.js";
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

  const webhookSetHandler =
    "const seen = new Set<string>();\nexport function handle(id: string) {\n  seen.add(id);\n}\n";

  test("unbounded-replay-cache catches uncapped Map/Set stores in handlers and allows bounded or local ones", async () => {
    assert.deepEqual(
      (
        await hits("unbounded-replay-cache", {
          "src/webhook.ts": webhookSetHandler,
          "src/subscription.ts":
            "export function subscription() {\n  const sent = new Set<string>();\n  return {\n    deliver(id: string) {\n      sent.add(id);\n    },\n  };\n}\n",
          "src/replay-service.ts":
            "export class ReplayService {\n  private readonly cache = new Map<string, number>();\n  record(k: string) {\n    this.cache.set(k, Date.now());\n  }\n}\n",
          "src/ctor-cache.ts":
            "export class CtorHandler {\n  seen: Set<string>;\n  constructor() {\n    this.seen = new Set();\n  }\n  handle(id: string) {\n    this.seen.add(id);\n  }\n}\n",
          "src/warn-only-size.ts":
            'const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) console.warn("full");\n  seen.add(id);\n}\n',
          "src/unrelated-cleanup.ts":
            "const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) cleanupMetrics();\n  seen.add(id);\n}\n",
          "src/mutate-before-return.ts":
            "const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) {\n    seen.add(id);\n    return;\n  }\n  seen.add(id);\n}\n",
          "src/bounded-cleanup-candidate.ts":
            "const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) cleanupCache(seen);\n  seen.add(id);\n}\n",
          "src/bounded-reject.ts":
            "const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) return;\n  seen.add(id);\n}\n",
          "src/bounded-throw.ts":
            'const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) throw new Error("cap");\n  seen.add(id);\n}\n',
          "src/bounded-evict.ts":
            "const seen = new Set<string>();\nexport function handle(id: string) {\n  if (seen.size >= 100) {\n    const first = seen.values().next().value;\n    if (first !== undefined) seen.delete(first);\n  }\n  seen.add(id);\n}\n",
          "src/bounded-clear.ts":
            "const cache = new Map<string, string>();\nexport function put(k: string, v: string) {\n  if (cache.size >= 100) cache.clear();\n  cache.set(k, v);\n}\n",
          "src/local-reader.ts":
            'export function repoFiles() {\n  const cache = new Map<string, string>();\n  return { read(p: string) { cache.set(p, "x"); } };\n}\n',
          "src/sync-mapper.ts":
            "export function fingerprint(items: string[]) {\n  const seen = new Map<string, number>();\n  return items.map((k) => { const n = seen.get(k) ?? 0; seen.set(k, n + 1); return n; });\n}\n",
          "src/stream-parser.ts":
            "export function parseStream() {\n  const seen = new Map<string, number>();\n  function record(k: string) { seen.set(k, (seen.get(k) ?? 0) + 1); }\n  return { consume(lines: string[]) { lines.forEach(record); } };\n}\n",
          "src/readonly.ts":
            'const allowed = new Set(["a", "b"]);\nexport function ok(x: string) {\n  return allowed.has(x);\n}\n',
          "src/webhook.test.ts":
            "const sent = new Set<string>();\nsent.add('x');\n",
        })
      ).sort(),
      [
        "src/ctor-cache.ts:4",
        "src/mutate-before-return.ts:1",
        "src/replay-service.ts:2",
        "src/subscription.ts:2",
        "src/unrelated-cleanup.ts:1",
        "src/warn-only-size.ts:1",
        "src/webhook.ts:1",
      ],
    );
  });

  test("non-atomic-config-write catches broken swap rollbacks, pre-deletes, and direct config writes", async () => {
    assert.deepEqual(
      (
        await hits("non-atomic-config-write", {
          "src/bad-swap.ts": [
            'import { existsSync, renameSync } from "node:fs";',
            "export function swap(paths: string[]) {",
            "  const replaced: string[] = [];",
            "  try {",
            "    for (const p of paths) {",
            "      if (existsSync(p)) renameSync(p, `${p}.backup`);",
            "      replaced.push(p);",
            "      renameSync(`${p}.next`, p);",
            "    }",
            "  } catch {",
            "    throw new Error('fail');",
            "  }",
            "}",
          ].join("\n"),
          "src/bad-for-var.ts": [
            'import { existsSync, renameSync } from "node:fs";',
            "export function swap(paths: string[]) {",
            "  const replaced: string[] = [];",
            "  try {",
            "    for (let i = 0; i < paths.length; i++) {",
            "      const p = paths[i]!;",
            "      if (existsSync(p)) renameSync(p, `${p}.backup`);",
            "      replaced.push(p);",
            "      renameSync(`${p}.next`, p);",
            "    }",
            "  } catch {",
            "    throw new Error('fail');",
            "  }",
            "}",
          ].join("\n"),
          "src/bad-for-indexed.ts": [
            'import { existsSync, renameSync } from "node:fs";',
            "export function swap(paths: string[]) {",
            "  const replaced: string[] = [];",
            "  try {",
            "    for (let i = 0; i < paths.length; i++) {",
            "      if (existsSync(paths[i]!)) renameSync(paths[i]!, `${paths[i]!}.backup`);",
            "      replaced.push(paths[i]!);",
            "      renameSync(`${paths[i]!}.next`, paths[i]!);",
            "    }",
            "  } catch {",
            "    throw new Error('fail');",
            "  }",
            "}",
          ].join("\n"),
          "src/ok-for-swap.ts": [
            'import { existsSync, renameSync } from "node:fs";',
            "export function swap(paths: string[]) {",
            "  const replaced: string[] = [];",
            "  try {",
            "    for (let i = 0; i < paths.length; i++) {",
            "      const p = paths[i]!;",
            "      replaced.push(p);",
            "      if (existsSync(p)) renameSync(p, `${p}.backup`);",
            "      renameSync(`${p}.next`, p);",
            "    }",
            "  } catch {",
            "    throw new Error('fail');",
            "  }",
            "}",
          ].join("\n"),
          "scripts/update-config.ts": [
            'import { writeFileSync } from "node:fs";',
            "export function save(configPath: string, data: string) {",
            "  writeFileSync(configPath, data);",
            "}",
          ].join("\n"),
          "src/bad-direct.ts": [
            'import { writeFileSync } from "node:fs";',
            "export function save(configPath: string, data: string) {",
            "  writeFileSync(configPath, data);",
            "}",
          ].join("\n"),
          "src/bad-direct-with-rename.ts": [
            'import { renameSync, writeFileSync } from "node:fs";',
            "export function save(configPath: string, otherTmp: string, otherPath: string, data: string) {",
            "  writeFileSync(configPath, data);",
            "  renameSync(otherTmp, otherPath);",
            "}",
          ].join("\n"),
          "src/bad-unlink.ts": [
            'import { renameSync, unlinkSync } from "node:fs";',
            "export function replace(membershipsPath: string) {",
            "  unlinkSync(membershipsPath);",
            "  renameSync(`${membershipsPath}.next`, membershipsPath);",
            "}",
          ].join("\n"),
          "src/ok-swap.ts": [
            'import { existsSync, renameSync } from "node:fs";',
            "export function swap(paths: string[]) {",
            "  const replaced: string[] = [];",
            "  try {",
            "    for (const p of paths) {",
            "      replaced.push(p);",
            "      if (existsSync(p)) renameSync(p, `${p}.backup`);",
            "      renameSync(`${p}.next`, p);",
            "    }",
            "  } catch {",
            "    throw new Error('fail');",
            "  }",
            "}",
          ].join("\n"),
          "src/ok-atomic.ts": [
            'import { renameSync, writeFileSync } from "node:fs";',
            "export function save(configPath: string, data: string) {",
            "  const tmp = `${configPath}.tmp`;",
            '  writeFileSync(tmp, data, { flag: "wx", mode: 0o600 });',
            "  renameSync(tmp, configPath);",
            "}",
          ].join("\n"),
          "src/ok-wx.ts": [
            'import { writeFileSync } from "node:fs";',
            "export function init(configPath: string) {",
            '  writeFileSync(configPath, "{}", { flag: "wx", mode: 0o600 });',
            "}",
          ].join("\n"),
        })
      ).sort(),
      [
        "scripts/update-config.ts:3",
        "src/bad-direct-with-rename.ts:3",
        "src/bad-direct.ts:3",
        "src/bad-for-indexed.ts:6",
        "src/bad-for-var.ts:7",
        "src/bad-swap.ts:6",
        "src/bad-unlink.ts:3",
      ],
    );
  });

  test("unbounded-replay-cache and non-atomic-config-write default to warning and respect enforce", async () => {
    const warnRoot = await repo({
      "src/webhook.ts": webhookSetHandler,
      "src/bad-direct.ts":
        'import { writeFileSync } from "node:fs";\nexport function save(configPath: string, data: string) {\n  writeFileSync(configPath, data);\n}\n',
    });
    const findings = await findAll(warnRoot);
    assert.equal(
      findings.find((f) => f.rule === "unbounded-replay-cache")?.severity,
      "warning",
    );
    assert.equal(
      findings.find((f) => f.rule === "non-atomic-config-write")?.severity,
      "warning",
    );
    assert.equal(await check(warnRoot, { staticOnly: true }), 0);

    const errRoot = await repo({
      "buildproveship-guardrails.json": JSON.stringify({
        enforce: ["unbounded-replay-cache", "non-atomic-config-write"],
      }),
      "src/webhook.ts": webhookSetHandler,
    });
    assert.equal(
      (await findAll(errRoot)).find((f) => f.rule === "unbounded-replay-cache")
        ?.severity,
      undefined,
    );
    assert.equal(await check(errRoot, { staticOnly: true }), 1);
  });
});
