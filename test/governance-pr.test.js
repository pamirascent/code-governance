// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Verify promotion, bounded exceptions and PR history in a disposable Git repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { repo } from "./guardrails-repo.js";
import { findAll, applyAllowlist } from "../guardrails/index.js";
import { history } from "../guardrails/test-first.js";

test("PR merge parent retains red proof and ignores symlinks", async () => {
  const root = await repo({ "README.md": "base" });
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.com");
  /** @param {string} name @param {string} value */
  function commit(name, value) {
    writeFileSync(join(root, name), value);
    git("add", ".");
    git("commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  }
  const base = commit("README.md", "initial");
  git("switch", "-qc", "topic");
  const red = commit("app.test.ts", "test('a',fn)");
  const head = commit("app.ts", "spawn('gh',args)");
  git("switch", "-q", "--detach", base);
  git("merge", "--no-ff", "-qm", "integration", head);
  const body = "Red run: " + red + " node --test app.test.ts";
  const { errors, changed } = history(root, base, body, head);
  assert.deepEqual(errors, []);
  assert.ok(history(root, base, "", head).errors.length);
  assert.throws(() => history(root, base, body, red));
  // The same graph is also a valid PR head with an internal merge.
  assert.deepEqual(history(root, base, body).errors, []);
  git("switch", "-q", "--detach", base);
  commit("parallel.ts", "export const parallel=true");
  git("merge", "--no-ff", "-qm", "parallel implementation", head);
  assert.ok(history(root, base, body).errors.length);
  symlinkSync(join(root, "app.ts"), join(root, "other.ts"));
  const enforce = ["classified-test", "official-sdk"];
  const hits = (await findAll(root, { enforce }, changed)).filter((x) =>
    enforce.includes(x.rule),
  );
  assert.deepEqual(hits.map((x) => x.rule).sort(), enforce);
  assert.ok(hits.every((x) => !x.severity));
  const warnings = (await findAll(root, {})).filter((x) =>
    enforce.includes(x.rule),
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.severity, "warning");
  const allow = [
    {
      path: "app.ts",
      rule: "official-sdk",
      match: "spawn",
      reason: "Approved CLI adapter fixture",
      max: 1,
    },
  ];
  assert.equal(applyAllowlist([...hits, ...hits], allow).allowed, 1);
});
