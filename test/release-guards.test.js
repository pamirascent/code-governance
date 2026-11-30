// Classification: unit; Not Reviewed. Synthetic: reads this repo's own package.json, release-plan.json and reusable-ci.yml.
// Guards the release and CI-speed mistakes of 30 Nov 2026 (RRDPLAT-136); it does not run a release or a workflow.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const read = (/** @type {string} */ path) => readFileSync(path, "utf8");
const pkg = JSON.parse(read("package.json"));
const plan = JSON.parse(read("release-plan.json"));

test("package.json version equals release-plan.json version", () => {
  // 9.0.0 and 10.0.0 both failed to release because the two disagreed.
  assert.equal(
    plan.version,
    pkg.version,
    "bump release-plan.json together with package.json",
  );
});

test("every node --test script sets --test-concurrency", () => {
  // The default is 1 on a 2-vCPU runner, which serialises every test file.
  const bare = Object.entries(pkg.scripts)
    .filter(
      ([, cmd]) =>
        /\bnode\b[^&|;]*--test\b/.test(String(cmd)) &&
        !String(cmd).includes("--test-concurrency"),
    )
    .map(([name]) => name);
  assert.deepEqual(bare, [], `set --test-concurrency in: ${bare.join(", ")}`);
});

test("every --cache-location in package.json is restored by reusable-ci", () => {
  const workflow = parse(read(".github/workflows/reusable-ci.yml"));
  const restored = JSON.stringify(workflow);
  const used = Object.values(pkg.scripts).flatMap((cmd) =>
    [...String(cmd).matchAll(/--cache-location\s+(\S+)/g)].map((m) => m[1]),
  );
  const missing = used.filter((path) => !restored.includes(path));
  assert.deepEqual(missing, [], `cache paths not restored: ${missing}`);
});

test("the release plan's measured candidate commit exists on main, not only on a PR branch", () => {
  // The merge queue squashes a PR, so a candidate taken from the PR branch is gone after the merge and the release
  // fails at `git rev-parse` (12.0.0, 30 Nov 2026). Point it at a commit that is already on main: a follow-up PR
  // that changes only release-plan.json. Skipped when git has no history to check.
  const candidate = plan.evidence?.candidateCommit;
  if (!candidate) return;
  const git = (/** @type {string[]} */ args) =>
    spawnSync("git", args, { encoding: "utf8" });
  if (git(["rev-parse", "--is-shallow-repository"]).stdout.trim() !== "false")
    return;
  const main = ["origin/main", "main"].find(
    (ref) => git(["rev-parse", "--verify", "-q", ref]).status === 0,
  );
  if (!main) return;
  assert.equal(
    git(["merge-base", "--is-ancestor", candidate, main]).status,
    0,
    `evidence candidate ${candidate} is not on ${main}: measure a commit that is already merged`,
  );
});
