// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: every workflow and template whose checkout keeps no credentials never runs an unauthenticated git network command; it does not run the workflows.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

// RRDPLAT-187: reusable-release-npm.yml 14.4.0 ran `git fetch origin main` after a `persist-credentials: false` checkout,
// so test-management's private v5.0.0 release failed with "could not read Username". Any later step that reaches the
// remote must pass the token through an http extraheader, as "Push release tags" does.
const NETWORK =
  /\bgit\b(?:\s+-c\s+(?:[^\s"]|"[^"]*")+)*\s+(?:fetch|pull|push|ls-remote|clone|remote\s+update)\b/;
const AUTHENTICATED = /http\.https:\/\/github\.com\/\.extraheader=/;

const directories = ["../.github/workflows/", "../templates/workflows/"];

/** @returns {{ file: string, workflow: { jobs?: Record<string, { steps?: { uses?: string, run?: string, with?: Record<string, unknown> }[] }> } }[]} */
function workflows() {
  return directories.flatMap((directory) => {
    const url = new URL(directory, import.meta.url);
    return readdirSync(url)
      .filter((name) => /\.ya?ml$/.test(name))
      .map((name) => ({
        file: `${directory.slice(3)}${name}`,
        workflow: parse(readFileSync(new URL(name, url), "utf8")),
      }));
  });
}

test("a step after a credential-less checkout never reaches the remote without the token", () => {
  let checked = 0;
  for (const { file, workflow } of workflows())
    for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
      let credentialless = false;
      for (const step of job.steps ?? []) {
        if (step.uses?.startsWith("actions/checkout@"))
          credentialless = step.with?.["persist-credentials"] === false;
        if (!credentialless || typeof step.run !== "string") continue;
        for (const line of step.run.split("\n")) {
          if (!NETWORK.test(line)) continue;
          checked++;
          assert.match(
            line,
            AUTHENTICATED,
            `${file} job ${name}: "${line.trim()}" runs after a persist-credentials: false checkout without the token header`,
          );
        }
      }
    }
  // The release workflow's tag push is the known authenticated call; losing it means the scan stopped matching.
  assert.ok(checked > 0, "the scan found no git network command at all");
});

test("the guard rejects the 14.4.0 fetch and accepts the header form", () => {
  const fetch = "git fetch --no-tags origin main:refs/remotes/origin/main";
  assert.ok(NETWORK.test(fetch) && !AUTHENTICATED.test(fetch));
  const push =
    'git -c http.https://github.com/.extraheader="AUTHORIZATION: basic $auth" push origin --tags';
  assert.ok(NETWORK.test(push) && AUTHENTICATED.test(push));
  assert.ok(
    !NETWORK.test(
      'git merge-base --is-ancestor "$GITHUB_SHA" refs/remotes/origin/main',
    ),
  );
});
