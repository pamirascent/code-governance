// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: every static guardrail finishes quickly on a consumer file with one 1.5 MB line; it does not check findings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

// hand-written-xml-parser hung on a 1.5 MB single line (30 Nov 2026). Each scanning rule must cap line length or file
// size, so a new rule cannot regress: one huge line in each kind of file must still finish well inside the limit.
const line = (/** @type {string} */ unit) =>
  unit.repeat(1_500_000 / unit.length);
const files = {
  "src/a.ts": `const x = "${line("a")}";\n`,
  "src/b.js": `export const a = [${line("1,")}];\n`,
  "src/c.py": `x = "${line("a")}"\n`,
  "src/d.xml": `<root>${line("<a>")}</root>\n`,
  "docs/e.md": `${line("word ")}\n`,
  "data.json": `{"k": "${line("a")}"}\n`,
  ".github/workflows/w.yml": `name: ${line("a")}\n`,
  "package.json": `{"name":"x","scripts":{"t":"${line("a")}"}}\n`,
};

test("every static guardrail finishes on a 1.5 MB single line in each file type", async () => {
  const root = await repo(files);
  const started = Date.now();
  await findAll(root);
  const seconds = (Date.now() - started) / 1000;
  assert.ok(seconds < 20, `guardrails took ${String(seconds)} s on huge lines`);
});
