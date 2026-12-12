// Classification: integration; the shared lint-staged Prettier-only config against a temporary repo; Not Reviewed.
// Evidence: synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import config from "../hooks/lint-staged.config.js";

const source = fileURLToPath(new URL("../", import.meta.url));
const jsCommand = config["*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"];

test("shared lint-staged config runs Prettier only (no ESLint) on staged JS/TS files", (t) => {
  assert.equal(typeof jsCommand, "string");
  assert.match(jsCommand, /^prettier\b/);
  assert.doesNotMatch(JSON.stringify(config), /\beslint\b/);

  const directory = mkdtempSync(join(tmpdir(), "lint-staged-prettier-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "sample.js");
  writeFileSync(file, "export const   x={a:1}\n");
  const [bin = "", ...args] = jsCommand.split(" ");
  const result = spawnSync(
    join(source, "node_modules/.bin", bin),
    [...args, "sample.js"],
    {
      cwd: directory,
      encoding: "utf8",
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(file, "utf8"), "export const x = { a: 1 };\n");

  // Unparseable JS fails Prettier so syntax errors are still caught on staged files.
  writeFileSync(file, "export const x = ;\n");
  const bad = spawnSync(
    join(source, "node_modules/.bin", bin),
    [...args, "sample.js"],
    {
      cwd: directory,
      encoding: "utf8",
    },
  );
  assert.notEqual(bad.status, 0);
});
