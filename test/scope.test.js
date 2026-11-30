import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The GitHub org and npm scope are buildproveship. History lives in CHANGELOG.md, docs/history/ and docs/findings/
// (the review notes keep the names the repos had when they were reviewed).
// `git grep` (tracked files only) is the platform tool for this; no library needed.
const OLD_SCOPE = ["@release", "ready"].join("");

test("no tracked file refers to the old npm scope outside history docs", () => {
  // git grep exits 1 when nothing matches, which is the passing case.
  const { stdout, status } = spawnSync(
    "git",
    [
      "grep",
      "-lI",
      "-e",
      OLD_SCOPE,
      "--",
      ".",
      ":!CHANGELOG.md",
      ":!docs/history",
      ":!docs/findings",
    ],
    { encoding: "utf8" },
  );
  assert.equal(status, 1, `old scope found in:\n${stdout}`);
});

// The package and repo moved to pamirascent/code-governance (RRDPLAT-136); the old names were retired and a repo
// that still points at them breaks on the next release. Built from parts so this file does not match itself.
const RETIRED_NAMES = [
  ["@build", "proveship/config"],
  ["build", "proveship/config"],
  ["noisegatemusic", "studio/code-governance"],
].map((parts) => parts.join(""));

test("no tracked file refers to a retired package or repo name outside history docs", () => {
  const { stdout, status } = spawnSync(
    "git",
    [
      "grep",
      "-lI",
      ...RETIRED_NAMES.flatMap((name) => ["-e", name]),
      "--",
      ".",
      ":!CHANGELOG.md",
      ":!release-plan.json",
      ":!docs/history",
      ":!docs/findings",
    ],
    { encoding: "utf8" },
  );
  assert.equal(status, 1, `retired names found in:\n${stdout}`);
});

test("package name uses the pamirascent scope", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(pkg.name, /^@pamirascent\//);
});
