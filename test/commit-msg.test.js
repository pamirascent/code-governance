// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the lightweight commit-msg Jira key check as a function and through the hooks CLI in a temporary git repo.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkCommitMessage } from "../hooks/commit-msg.js";

const cli = fileURLToPath(new URL("../hooks/cli.js", import.meta.url));

test("the subject must start with a Jira key; git-generated subjects pass", () => {
  assert.match(checkCommitMessage("no key here") ?? "", /Jira key/);
  assert.equal(checkCommitMessage("RRDPLAT-1: fine"), undefined);
  assert.equal(checkCommitMessage('Revert "x"'), undefined);
  assert.equal(checkCommitMessage("Merge pull request #1"), undefined);
  assert.equal(checkCommitMessage("fixup! RRDPLAT-1: x"), undefined);
  assert.equal(checkCommitMessage("squash! RRDPLAT-1: x"), undefined);
});

test("the hooks CLI enforces Jira keys on commit-msg", (t) => {
  const root = mkdtempSync(join(tmpdir(), "commit-msg-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const message = join(root, "MSG");
  const run = () =>
    spawnSync(process.execPath, [cli, "commit-msg", message], {
      cwd: root,
      encoding: "utf8",
    });

  writeFileSync(message, "missing key\n");
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Jira key/);

  writeFileSync(message, "RRDPLAT-533: thin hooks\n");
  assert.equal(run().status, 0);
});
