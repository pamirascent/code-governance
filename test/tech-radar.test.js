// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: December shared toolchain and isolated trial boundaries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (/** @type {string} */ path) => readFileSync(path, "utf8");
test("December build pins and compiler ceiling", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.packageManager, "pnpm@12.29.0");
  assert.equal(read(".nvmrc").trim(), "24.24.0");
  assert.match(
    read("templates/devcontainer-node.json"),
    /prepare pnpm@12 --activate/,
  );
  for (const name of ["typescript", "eslint", "prettier"]) {
    assert.equal(pkg.peerDependencies[name], pkg.devDependencies[name]);
    assert.notEqual(pkg.peerDependenciesMeta?.[name]?.optional, true);
  }
  assert.match(pkg.scripts["renovate:check"], /renovate@45\.32\.4 /);
  const scan = read(".github/workflows/internal-security-scan.yml");
  assert.ok(scan.includes("v12.29.0/pnpm-linux-x64.tar.gz"));
  assert.ok(
    scan.includes(
      "a53b536f534d100d1b1d7e7409495910bd52b2014a73156ae1dd463db8b61eaf",
    ),
  );
});
test("trial tools and exact Turnstile hosts stay separate from adoption", () => {
  const policy = JSON.parse(read("presets/tech-radar-2026-12.json"));
  assert.deepEqual(policy, {
    adopt: { "@playwright/test": "1.66.0", vitest: "5.1.2" },
    trial: {
      node: "26.15.0",
      typescript: "6.0.3",
      k6: "v2.4.0",
      output: "opentelemetry",
      cf: "1.0.0",
      wrangler: "4.171.1",
    },
    edgeOrigins: [
      "https://hagen.challenges.cloudflare.com",
      "https://brunhild.challenges.cloudflare.com",
    ],
    hold: [
      "typescript@7.0.2",
      "appium@4.1.0",
      "@google/adk@2.5.0",
      "drizzle-orm@1.0.0-rc.6",
      "@tanstack/*",
    ],
  });
});
