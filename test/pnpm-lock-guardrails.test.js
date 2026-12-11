// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: pnpm-lock.yaml dependency-source and unpublished-internal-dependency guardrails against throwaway git repos.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

/** @param {Record<string, string>} files */
async function lockHits(files) {
  return (await findAll(await repo(files)))
    .filter(
      (f) =>
        f.rule === "dependency-source" ||
        f.rule === "unpublished-internal-dependency",
    )
    .map((f) => `${f.rule} ${f.path}:${String(f.line)}`);
}

describe("pnpm-lock.yaml guardrails", () => {
  test("flags git, file, tarball hosts and escaping links, and passes workspace links and registry tarballs", async () => {
    const badHits = await lockHits({
      "package.json": JSON.stringify({
        dependencies: { "@buildproveship/ui-web": "^0.9.0" },
      }),
      "pnpm-lock.yaml": [
        "lockfileVersion: '9.0'",
        "importers:",
        "  .:",
        "    dependencies:",
        "      '@buildproveship/bad-link':",
        "        specifier: ^1.0.0",
        "        version: link:../outside/dist",
        "      local-file:",
        "        specifier: ^1.0.0",
        "        version: file:../local-file",
        "packages:",
        "  'gitpkg@1.0.0':",
        "    resolution: {type: git, repo: https://github.com/x/y.git, commit: abc123}",
        "  '@buildproveship/tar@1.0.0':",
        "    resolution: {tarball: https://github.com/buildproveship/tar/releases/download/v1.0.0/tar.tgz}",
      ].join("\n"),
    });
    assert.deepEqual(
      badHits.filter((h) => h.startsWith("dependency-source")),
      [
        "dependency-source pnpm-lock.yaml:10",
        "dependency-source pnpm-lock.yaml:12",
      ],
    );
    assert.deepEqual(
      badHits.filter((h) => h.startsWith("unpublished-internal-dependency")),
      [
        "unpublished-internal-dependency pnpm-lock.yaml:7",
        "unpublished-internal-dependency pnpm-lock.yaml:14",
      ],
    );

    const goodHits = await lockHits({
      "package.json": JSON.stringify({
        workspaces: ["packages/*"],
        dependencies: {
          "@buildproveship/ui-web": "^0.9.0",
          "@buildproveship/ws": "^1.0.0",
        },
      }),
      "pnpm-lock.yaml": [
        "lockfileVersion: '9.0'",
        "importers:",
        "  .:",
        "    dependencies:",
        "      '@buildproveship/ws':",
        "        specifier: ^1.0.0",
        "        version: link:packages/ws",
        "      '@buildproveship/ui-web':",
        "        specifier: ^0.9.0",
        "        version: 0.9.0",
        "packages:",
        "  '@buildproveship/ui-web@0.9.0':",
        "    resolution: {tarball: https://npm.pkg.github.com/download/@buildproveship/ui-web/0.9.0/abc}",
      ].join("\n"),
    });
    assert.deepEqual(goodHits, []);
  });

  test("scans all documents in a multi-document pnpm v12 lockfile", async () => {
    const hits = await lockHits({
      "package.json": JSON.stringify({
        dependencies: { "git-dep": "^1.0.0" },
      }),
      "pnpm-lock.yaml": [
        "lockfileVersion: '9.0'",
        "importers:",
        "  .:",
        "    dependencies:",
        "      pnpm:",
        "        specifier: ^12.0.0",
        "        version: 12.28.0",
        "---",
        "lockfileVersion: '9.0'",
        "importers:",
        "  .:",
        "    dependencies:",
        "      git-dep:",
        "        specifier: ^1.0.0",
        "        version: git+https://github.com/example/git-dep.git#abc",
        "packages:",
        "  'git-dep@git+https://github.com/example/git-dep.git#abc':",
        "    resolution: {type: git, repo: https://github.com/example/git-dep.git, commit: abc}",
      ].join("\n"),
    });
    assert.ok(
      hits.some((h) => h.startsWith("dependency-source pnpm-lock.yaml:")),
    );
  });
});
