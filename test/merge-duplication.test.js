// Test classification: integration
// Evidence: synthetic GitHub refs and real pinned jscpd, through the installed CLI entry point.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { cli, repo } from "./guardrails-repo.js";

test("the merge scan rejects combined duplicates and stale or missing GitHub refs", async () => {
  const root = await repo(
    {
      "buildproveship-guardrails.json": JSON.stringify({
        jscpd: { threshold: 0.99 },
      }),
      "base.ts": "export const initial = true;\n",
    },
    { skill: false },
  );
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    ).trim();
  /** @param {string[]} parents */
  const commit = (...parents) =>
    git(
      "commit-tree",
      git("write-tree"),
      "-m",
      "Fixture",
      ...parents.flatMap((p) => ["-p", p]),
    );
  git("add", ".");
  const original = commit();
  const block = Array.from(
    { length: 40 },
    (_, i) =>
      `export function operation${i}(n: number) { return n * ${i} + ${i + 1}; }`,
  ).join("\n");
  /** @param {string} file */
  const side = (file) => {
    git("read-tree", original);
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), block);
    git("add", "--", file);
    return commit(original);
  };
  const left = side("left.ts");
  const right = side("src/right.ts");
  /** @param {string} base @param {string} head @param {string} result */
  const publish = (base, head, result) => {
    git("update-ref", "refs/heads/main", base);
    git("update-ref", "refs/pull/7/head", head);
    git("update-ref", "refs/pull/7/merge", result);
  };
  /** @param {string} base @param {string} head @param {string} result */
  const scan = (base, head, result) =>
    spawnSync(
      process.execPath,
      [cli, "merge-duplication", root, "7", base, head, result],
      { encoding: "utf8" },
    );
  for (const head of [left, right]) {
    git("read-tree", head);
    const result = commit(original, head);
    publish(original, head, result);
    const measured = scan(original, head, result);
    assert.equal(measured.status, 0, measured.stderr + measured.stdout);
    assert.match(measured.stdout, /0\.00%/);
  }
  git("read-tree", right);
  git("add", "left.ts");
  const combined = commit(left, right);
  publish(left, right, combined);
  const measured = scan(left, right, combined);
  assert.equal(measured.status, 1, measured.stderr + measured.stdout);
  assert.match(measured.stdout, /Clones found/i);
  assert.match(
    measured.stdout + measured.stderr,
    /too many duplicates \(50\.0%\) over threshold/i,
  );
  // Extend the real PR head, then merge that tree with the independently added left copy.
  /** @param {Record<string,string>} files */
  function tampered(files) {
    git("read-tree", right);
    for (const [path, contents] of Object.entries(files)) {
      writeFileSync(join(root, path), contents);
      git("add", "--", path);
    }
    const head = commit(right);
    git("read-tree", combined);
    for (const path of Object.keys(files)) git("add", "--", path);
    const result = commit(left, head);
    publish(left, head, result);
    return scan(left, head, result);
  }
  for (const path of [".gitignore", "src/.gitignore"]) {
    const ignored = tampered({ [path]: "right.ts\n" });
    assert.equal(ignored.status, 1, ignored.stdout + ignored.stderr);
    assert.match(ignored.stderr, /too many duplicates \(50\.0%\)/i);
  }
  for (const path of [
    ".ignore",
    "src/.ignore",
    ".jscpd.json",
    "src/.jscpd.json",
  ]) {
    const result = tampered({ [path]: "{}" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unsupported/);
  }
  const options = JSON.stringify({ threshold: 100, ignore: ["**/*.ts"] });
  const untrustedPolicy = tampered({
    "buildproveship-guardrails.json": JSON.stringify({
      jscpd: { threshold: 100, paths: ["missing"] },
    }),
    "package.json": JSON.stringify({ jscpd: JSON.parse(options) }),
    ".jscpd-baseline.json": "{}",
    ".jscpdrc": options,
    ".jscpdignore": "*.ts",
  });
  assert.equal(untrustedPolicy.status, 1);
  assert.match(untrustedPolicy.stdout, /at or below 0\.99%/);
  assert.match(untrustedPolicy.stderr, /too many duplicates \(50\.0%\)/i);
  const directive = "// jscpd:ignore-start\n" + block + "\n// jscpd:ignore-end";
  const suppressed = tampered({ "src/right.ts": directive });
  assert.notEqual(suppressed.status, 0);
  assert.match(suppressed.stderr, /inline suppression/);
  // Moving an already trusted suppression to a new name changes its scope.
  git("read-tree", right);
  writeFileSync(join(root, "src/right.ts"), directive);
  git("add", "src/right.ts");
  const trusted = commit(right);
  git("add", "left.ts");
  const unrelated = commit(trusted);
  const retained = commit(trusted, unrelated);
  publish(trusted, unrelated, retained);
  const unchanged = scan(trusted, unrelated, retained);
  assert.equal(unchanged.status, 0, unchanged.stdout + unchanged.stderr);
  writeFileSync(
    join(root, "src/right.ts"),
    directive.replace(block, block + "\n" + block),
  );
  git("add", "src/right.ts");
  const altered = commit(trusted);
  const edited = commit(trusted, altered);
  publish(trusted, altered, edited);
  assert.match(scan(trusted, altered, edited).stderr, /inline suppression/);
  git("read-tree", trusted);
  writeFileSync(join(root, "src/right.ts"), directive);
  git("mv", "src/right.ts", "src/renamed.ts");
  const renamed = commit(trusted);
  const moved = commit(trusted, renamed);
  publish(trusted, renamed, moved);
  assert.match(scan(trusted, renamed, moved).stderr, /inline suppression/);
  publish(left, right, combined);
  assert.match(scan(original, right, combined).stderr, /stale/);
  publish(original, right, combined);
  assert.match(scan(original, right, combined).stderr, /requested parents/);
  git("update-ref", "-d", "refs/pull/7/merge");
  const missing = scan(original, right, combined);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Missing or stale/);
});
