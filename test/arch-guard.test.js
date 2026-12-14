// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Architecture rule variants, baseline integrity and Git index behavior in a disposable repository.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  symlinkSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { measure, compare } from "../guardrails/arch-guard.js";

test("production dependencies, APIs and query variants", () => {
  for (const value of [
    "import axios from 'axios'",
    'require("node:sqlite")',
    "new DatabaseSync()",
    "import('@hey-api/openapi-ts')",
    "import '@openapitools/openapi-generator-cli'",
    "db.query(\n'SELECT * FROM t')",
    "pool.query(\u0060insert into a\u0060)",
    "client.models.generateContent({})",
    "https://generativelanguage.googleapis.com",
    "console.warn(1)",
    "console['info'](2)",
    "process.env.X",
    "process['env'].X",
  ])
    assert.ok(Object.keys(measure("src/app.ts", value)).length, value);
  for (const value of [
    "from sqlite3 import connect",
    "import urllib.request",
    "from urllib import request",
    "import fcntl",
    "from http.server import ThreadingHTTPServer",
    "client.models.generate_content()",
    "cur.execute('UPDATE x')",
  ])
    assert.ok(Object.keys(measure("app.py", value)).length, value);
  assert.deepEqual(
    measure(
      "src/app.ts",
      "logger.info(config.api); client.interactions.create(data)",
    ),
    {},
  );
  assert.deepEqual(measure("src/config/env.ts", "process.env.PORT"), {});
  assert.deepEqual(
    measure("src/app.test.ts", "console.log(process.env.X)"),
    {},
  );
});

test("inventory, hook copies, retired owners and host-specific paths", () => {
  for (const path of [
    "scripts/repository-inventory/generated/a.json",
    "scripts/source-inventory/a.json",
    ".claude/hooks/no-bypass.js",
    `skills/${"release" + "ready-code-quality"}/SKILL.md`,
    `.claude/skills/${"release" + "ready-code-quality"}/SKILL.md`,
    "release" + "ready-guardrails.json",
  ])
    assert.equal(measure(path, "")["forbidden-file"], 1);
  assert.deepEqual(measure("scripts/source-inventory/generate.ts", ""), {});
  assert.equal(
    measure(
      "docs/setup.md",
      [
        "Release" + "Ready",
        "noisegatemusicstudio/code-" + "quality",
        "noisegatemusicstudio/code-" + "governance",
        "/Volumes/" + "A010",
        "/opt/" + "homebrew",
      ].join(" "),
    )["retired-reference"],
    5,
  );
});

test("line and rule ceilings are independent and must follow reductions", () => {
  const lines = "a\n".repeat(500);
  assert.deepEqual(measure("a.ts", lines), {});
  const debt = { "a.ts": measure("a.ts", lines + "a") };
  assert.equal(debt["a.ts"].lines, 501);
  assert.deepEqual(compare(debt, debt, true), []);
  assert.equal(compare({ "a.ts": { lines: 502 } }, debt, true).length, 1);
  assert.equal(compare({ "b.ts": { lines: 501 } }, debt, true).length, 2);
  assert.equal(compare({}, debt, true).length, 1);
  assert.equal(compare({ "a.ts": { console: 1 } }, debt, false).length, 1);
});

test("Git base rejects inflated ceilings, local check reads staged content", () => {
  const cwd = mkdtempSync(join(tmpdir(), "arch-"));
  const cli = join(import.meta.dirname, "../guardrails/arch-cli.js");
  const run = /** @param {...string} args */ (...args) =>
    spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  const git = /** @param {...string} args */ (...args) =>
    execFileSync("git", args, { cwd });
  try {
    git("init", "-q");
    const path = join(cwd, "a.ts");
    writeFileSync(path, "console.info(1)");
    git("add", "a.ts");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-qm",
      "Initial",
    );
    const baseline = join(cwd, ".bps-arch-baseline.json");
    writeFileSync(baseline, run("--baseline").stdout);
    assert.equal(run("--base", "HEAD").status, 0);
    writeFileSync(path, "console.info(1);console.log(2)");
    git("add", "a.ts");
    writeFileSync(baseline, run("--baseline").stdout);
    assert.match(run("--base", "HEAD").stderr, /exceeds/);
    assert.match(run("--", "--base", "HEAD").stderr, /exceeds/);
    writeFileSync(path, "");
    writeFileSync(baseline, "{}");
    assert.match(run("--staged").stderr, /exceeds/);
    assert.equal(run().status, 0);
    writeFileSync(join(cwd, "new.ts"), "console.info(1)");
    git("add", "new.ts");
    writeFileSync(baseline, run("--baseline").stdout);
    assert.match(run("--base", "HEAD").stderr, /new\.ts .*exceeds/);
    symlinkSync("a.ts", join(cwd, "linked.ts"));
    git("add", "linked.ts");
    assert.match(run().stderr, /Symlinked source/);
    assert.match(run("--staged").stderr, /Symlinked source/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("anonymous resolution cannot redirect the GitHub Packages publication", () => {
  const read = (/** @type {string} */ path) =>
    readFileSync(join(import.meta.dirname, "..", path), "utf8");
  assert.match(
    read(".npmrc"),
    /^@pamirascent:registry=https:\/\/registry\.npmjs\.org$/mu,
  );
  const release = parse(read(".github/workflows/release.yml"));
  const publish = release.jobs.publish.steps.find(
    (/** @type {{name?:string}} */ step) =>
      step.name === "Publish to GitHub Packages",
  );
  assert.match(publish.run, /cd "\$RUNNER_TEMP\/package"\s+npm publish/);
});

test("Biome bans subpaths with pattern objects for every banned package", () => {
  const options = JSON.parse(
    readFileSync(join(import.meta.dirname, "../presets/biome.json"), "utf8"),
  ).linter.rules.style.noRestrictedImports.options;
  assert.deepEqual(
    options.patterns[0].group,
    Object.keys(options.paths).map((name) => name + "/**"),
  );
});
