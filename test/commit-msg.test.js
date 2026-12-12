// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the commit-msg rule (Jira key, Rules: line for decision records) as a function and through the hooks CLI in a temporary git repo; not Husky installation.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkCommitMessage } from "../hooks/commit-msg.js";

const cli = fileURLToPath(new URL("../hooks/cli.js", import.meta.url));

test("the subject must start with a Jira key; git-generated subjects pass", () => {
  assert.match(checkCommitMessage("no key here", []) ?? "", /Jira key/);
  assert.equal(checkCommitMessage("RRDPLAT-1: fine", []), undefined);
  assert.equal(
    checkCommitMessage('Revert "x"', ["docs/design/approvals.md"]),
    undefined,
  );
});

test("a decision record needs a Rules: line", () => {
  for (const path of [
    "docs/design/approvals.md",
    "docs/design/approvals.json",
    "docs/design/decisions.json",
    "docs/design/design-standard.md",
    "docs/decisions/adr-004-x.md",
    "decisions.md",
  ]) {
    assert.match(
      checkCommitMessage("RRDSCRUM-1: record approval", [path]) ?? "",
      /Rules: updated/,
      path,
    );
  }
});

test("a valid Rules: line, or a change to the rules skill itself, satisfies it", () => {
  const records = ["docs/design/approvals.md"];
  assert.equal(
    checkCommitMessage(
      "RRDSCRUM-1: x\n\nRules: updated pamirascent/code-governance#96\n",
      records,
    ),
    undefined,
  );
  assert.equal(
    checkCommitMessage(
      "RRDSCRUM-1: x\n\nRules: no change (approval of an existing rule)\n",
      records,
    ),
    undefined,
  );
  assert.equal(
    checkCommitMessage("RRDSCRUM-1: x", [
      ...records,
      "skills/buildproveship-rules/references/design.md",
    ]),
    undefined,
  );
});

test("a vague Rules: line and other files are judged correctly", () => {
  const records = ["docs/design/approvals.md"];
  assert.ok(
    checkCommitMessage("RRDSCRUM-1: x\n\nRules: no change (n/a)\n", records),
  );
  assert.ok(checkCommitMessage("RRDSCRUM-1: x\n\nRules: updated\n", records));
  assert.equal(
    checkCommitMessage("RRDSCRUM-1: x", ["src/approvals.ts", "README.md"]),
    undefined,
  );
});

test("the hooks CLI reads the staged files from git", () => {
  const root = mkdtempSync(join(tmpdir(), "commit-msg-"));
  const git = (/** @type {string[]} */ ...args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  mkdirSync(join(root, "docs/design"), { recursive: true });
  writeFileSync(join(root, "docs/design/approvals.md"), "# Approvals\n");
  git("add", ".");
  const message = join(root, "MSG");
  const run = () =>
    spawnSync(process.execPath, [cli, "commit-msg", message], {
      cwd: root,
      encoding: "utf8",
    });
  writeFileSync(message, "RRDSCRUM-1: record approval\n");
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(
    failed.stderr,
    /docs\/design\/approvals\.md records an owner decision/,
  );
  writeFileSync(
    message,
    "RRDSCRUM-1: record approval\n\nRules: updated pamirascent/code-governance#96\n",
  );
  assert.equal(run().status, 0);
});
