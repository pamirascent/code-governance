// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Offline signals, deterministic proposals and workflow authority.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { catalog, harvest, markdown } from "../guardrails/evolve.js";

const base = {
  repo: "buildproveship/example",
  pattern: "stale redirect target",
  id: "1",
  kind: "design-audit",
};
const rows = [
  base,
  base,
  {
    ...base,
    kind: "copilot",
    resolved: true,
    pattern: "Stale_redirect-target",
  },
  { ...base, kind: "bugfix", branch: "bugfix/sample", merged: true },
];
test("deduplicates sources, ignores open work and detects registered lessons and rules", async () => {
  const registry = await catalog();
  const bundle = harvest(rows, registry);
  assert.equal(bundle.length, 1);
  assert.equal(bundle[0]?.count, 3);
  assert.equal(
    bundle[0]?.lesson,
    "BPS-LESSON-" + String(registry.last + 1).padStart(3, "0"),
  );
  assert.deepEqual(
    harvest(
      [
        base,
        base,
        { ...base, kind: "copilot", resolved: false },
        { ...base, kind: "bugfix", merged: true, branch: "feature/example" },
        { ...base, id: "2", repo: "outside/example" },
      ],
      registry,
    ),
    [],
  );
  for (const change of [
    { pattern: "sync-revoke-object-url" },
    { lesson: "BPS-LESSON-004" },
    { rule: "ci-curl-unpinned-bearer" },
    { pattern: "Preserve retry distinctions" },
    { pattern: "private@example.org" },
  ]) {
    assert.deepEqual(
      harvest(
        rows.map((r) => ({ ...r, ...change })),
        registry,
      ),
      [],
    );
  }
});
test("CLI emits stable Markdown and JSON without raw metadata", async () => {
  const expected = harvest(rows, await catalog());
  for (const args of [[], ["--markdown"]]) {
    const input = JSON.stringify(
      rows.toReversed().map((row) => ({ ...row, body: "private@example.org" })),
    );
    const result = spawnSync(
      process.execPath,
      ["guardrails/evolve-cli.js", ...args],
      { input, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      args.length
        ? markdown(expected)
        : JSON.stringify(expected, null, 2) + "\n",
    );
    assert.match(result.stdout, /matchesUnsafeSyntax/);
    assert.match(result.stdout, /safeFixture/);
    assert.doesNotMatch(result.stdout, /private|example/);
  }
  const bad = spawnSync(process.execPath, ["guardrails/evolve-cli.js"], {
    input: "secret!",
    encoding: "utf8",
  });
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stderr, /secret!/);
});
test("weekly proposal job permits only labelled issues and gated artifact upload", () => {
  const yaml = readFileSync(
    ".github/workflows/autonomous-evolution.yml",
    "utf8",
  );
  const wf = parse(yaml);
  assert.deepEqual(wf.permissions, {});
  assert.deepEqual(wf.jobs.proposal.permissions, {
    contents: "read",
    issues: "write",
  });
  assert.equal(wf.on.schedule.length, 1);
  assert.ok(Object.hasOwn(wf.on, "workflow_dispatch"));
  assert.equal(yaml.match(/if: steps.harvest.outputs.found/g)?.length, 2);
  assert.match(yaml, /evolution-proposal/);
  assert.doesNotMatch(yaml, /git push|gh pr |npm publish|contents: write/);
});
test("collector skips missing token and binds ZIP data to source without extraction", () => {
  const result = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import io, json, runpy, zipfile
collector = runpy.run_path("scripts/evolution-signals.py")
assert collector["collect"]() == []
for name in ["evolution-signal-a.json","../evolution-signal-a.json"]:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf,"w") as z:
        z.writestr(name, '[{"repo":"spoof"}]')
    try:
        records = collector["decode"](buf.getvalue(), "buildproveship/example")
        assert records == [{"repo":"buildproveship/example"}] and "/" not in name
    except ValueError:
        assert "/" in name
`,
    ],
    { encoding: "utf8", env: { PATH: process.env.PATH, GH_TOKEN: "" } },
  );
  assert.equal(result.status, 0, result.stderr);
});

test("selects the oldest open marked issue across pages and closes only bot-owned duplicates", () => {
  const yaml = readFileSync(
    ".github/workflows/autonomous-evolution.yml",
    "utf8",
  );
  const marker = /marker="([^"]+)"/.exec(yaml)?.[1];
  assert.ok(marker);
  const owned = {
    user: { login: "github-actions[bot]" },
    state: "open",
    body: marker + "\nsummary",
    number: 8,
  };
  /** @param {unknown[][]} pages */
  function plan(pages) {
    const result = spawnSync(
      process.execPath,
      ["scripts/evolution-issues.js", String(marker)],
      {
        input: JSON.stringify(pages),
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const closed = { ...owned, number: 1, state: "closed" };
  assert.deepEqual(
    plan([
      [closed, owned, { ...owned, number: 2, user: { login: "human" } }],
      [
        { ...owned, number: 3, body: null },
        { ...owned, number: 4, pull_request: {} },
        { ...owned, number: 5 },
      ],
    ]),
    { primary: 5, duplicates: [8] },
  );
  assert.deepEqual(plan([[closed]]), { primary: 1, duplicates: [] });
  assert.deepEqual(plan([[]]), { primary: null, duplicates: [] });
});
