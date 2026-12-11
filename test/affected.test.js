// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: affected test and type-check selection on throwaway source trees (RRDPLAT-171).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import {
  affectedProjects,
  affectedTests,
  changesEverything,
  scannedFolders,
} from "../hooks/affected.js";

const fixtureRoot = mkdtempSync(join(tmpdir(), "config-affected-"));
after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

/** A small monorepo: app -> shared package, plus an unrelated package, each with a test and a tsconfig. */
function monorepo() {
  const root = mkdtempSync(join(fixtureRoot, "repo-"));
  const files = {
    "packages/shared/src/index.ts": "export const shared = 1;\n",
    "packages/shared/src/index.test.ts":
      'import { shared } from "./index.js";\nvoid shared;\n',
    "packages/shared/tsconfig.json": '{ "include": ["src"] }',
    "apps/web/src/page.ts":
      'import { shared } from "@x/shared";\nexport const page = shared;\n',
    "apps/web/src/page.test.ts":
      'import { page } from "./page.js";\nvoid page;\n',
    "apps/web/tsconfig.json": '{ "include": ["src"] }',
    "packages/other/src/other.ts": "export const other = 2;\n",
    "packages/other/src/other.test.ts":
      'import { other } from "./other.js";\nvoid other;\n',
    "packages/other/tsconfig.json": '{ "include": ["src"] }',
    "tests/docs.test.ts": "// Scans: docs\nexport {};\n",
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        paths: { "@x/shared": ["./packages/shared/src/index.ts"] },
      },
    }),
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const options = { sources: ["apps", "packages", "tests"] };
const projects = [
  "apps/web/tsconfig.json",
  "packages/other/tsconfig.json",
  "packages/shared/tsconfig.json",
];

describe("affected tests", () => {
  test("a change in a shared package triggers the tests of its dependents, not of unrelated code", () => {
    const root = monorepo();
    assert.deepEqual(
      affectedTests(root, ["packages/shared/src/index.ts"], options),
      ["apps/web/src/page.test.ts", "packages/shared/src/index.test.ts"],
    );
  });

  test("a change in a leaf runs only its own test", () => {
    assert.deepEqual(
      affectedTests(monorepo(), ["packages/other/src/other.ts"], options),
      ["packages/other/src/other.test.ts"],
    );
  });

  test("a changed test runs itself", () => {
    assert.deepEqual(
      affectedTests(monorepo(), ["apps/web/src/page.test.ts"], options),
      ["apps/web/src/page.test.ts"],
    );
  });

  test("a test that scans a folder runs when that folder changes", () => {
    assert.deepEqual(affectedTests(monorepo(), ["docs/a.md"], options), [
      "tests/docs.test.ts",
    ]);
    assert.deepEqual(scannedFolders("// Scans: a b, c\n"), ["a", "b", "c"]);
  });

  test("a config or lockfile change runs every test", () => {
    for (const file of [
      "package-lock.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "tsconfig.base.json",
      "eslint.config.mts",
    ]) {
      assert.ok(changesEverything([file]));
      assert.equal(affectedTests(monorepo(), [file], options).length, 4);
    }
  });
});

describe("affected projects", () => {
  test("a shared package change type-checks its dependents and itself, not unrelated projects", () => {
    assert.deepEqual(
      affectedProjects(
        monorepo(),
        projects,
        ["packages/shared/src/index.ts"],
        options,
      ),
      ["apps/web/tsconfig.json", "packages/shared/tsconfig.json"],
    );
  });

  test("a config change type-checks every project", () => {
    assert.deepEqual(
      affectedProjects(monorepo(), projects, ["package-lock.json"], options),
      projects,
    );
  });
});
