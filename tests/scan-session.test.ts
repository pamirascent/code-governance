// Test classification: contract
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Runtime pin parity, verified-image isolation and bounded scheduling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inEngineSession, verifiedImage } from "../src/scan-session.js";
import { digest } from "../src/bounded-read.js";
import { approvedPrettierVersion } from "../src/prettier-adapter.js";
import { approvedVersions } from "../src/eslint-adapter.js";
import { workerPins } from "../src/worker-pins.js";
import { runCoreEngines } from "../src/quality-scan-engines.js";
import { scopeFromEnvironment, runEngines } from "../src/quality-scan-run.js";
await test("[G2-650] manifest requires exactly the guarded runtime versions", async () => {
  const manifest = JSON.parse(await readFile("package.json", "utf8")) as {
    peerDependencies: Record<string, string>;
    peerDependenciesMeta: Record<string, { optional: boolean }>;
    dependencies: Record<string, string>;
  };
  const companion = JSON.parse(
    await readFile("scanner/package.json", "utf8"),
  ) as { version: string; dependencies: Record<string, string> };
  const scanner = "@pamirascent/quality-scanner";
  assert.deepEqual(manifest.peerDependenciesMeta, {
    [scanner]: { optional: true },
  });
  const heavy = (name: string) =>
    name.startsWith("@ast-grep/") || name === "@google/genai";
  assert.deepEqual(Object.keys(manifest.dependencies).filter(heavy), []);
  assert.ok(companion.dependencies["@ast-grep/napi"]);
  assert.ok(companion.dependencies["@google/genai"]);
  assert.deepEqual(manifest.peerDependencies, {
    [scanner]: companion.version,
    ...workerPins,
    prettier: approvedPrettierVersion,
  });
  assert.equal(approvedVersions.eslint, workerPins.eslint);
});
await test("[G2-648] a verified image survives path replacement only for its own run", async () => {
  const root = await mkdtemp(join(tmpdir(), "engine-session-"));
  try {
    const path = join(root, "tool");
    const bytes = Buffer.alloc(65537, 7);
    const sha = digest(bytes);
    await writeFile(path, bytes);
    await inEngineSession(async () => {
      const first = await verifiedImage(path, sha, bytes.length);
      await writeFile(path, "changed");
      assert.equal(await verifiedImage(path, sha, bytes.length), first);
      await assert.rejects(verifiedImage(path, sha, 10));
    });
    await assert.rejects(
      inEngineSession(() => verifiedImage(path, sha, bytes.length)),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
await test("[G2-653c] core scheduling overlaps two engines and honors explicit Git", async () => {
  const options = {
    repo: process.cwd(),
    scope: scopeFromEnvironment({}, "a".repeat(40)),
    selected: [],
    tools: {},
    installErrors: {},
    gitExecutable: "relative-git",
    rulesDirectory: "rules/semgrep",
  };
  let peak = 0;
  let active = 0;
  await runCoreEngines(
    async () => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
    },
    options,
    [],
  );
  assert.equal(peak, 2);
  await assert.rejects(runEngines(options), /absolute local Git/);
});
