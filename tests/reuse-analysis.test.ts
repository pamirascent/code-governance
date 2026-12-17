/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: Local language parsing, comparison, isolation and review lifetime.
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reuseSession,
  type ReusePolicy,
  type Snapshot,
} from "../src/reuse-analysis.js";
const a = {
  tenant: "team",
  org: "buildproveship",
  repository: "one",
  commit: "a".repeat(40),
  branch: "main",
  complete: true,
};
const b = { ...a, repository: "two", commit: "b".repeat(40) };
const policy: ReusePolicy = {
  org: a.org,
  tenant: a.tenant,
  audience: "customer",
  allow: [a, { ...b, sharedPackage: true }],
  authorized: () => true,
  expiresAt: Number.MAX_SAFE_INTEGER,
};
const body = "{ const total = value + 2; return total * 7 + 4; }";
const fixtures = {
  ts: "function calculate(value:number)" + body,
  js: "function calculate(value)" + body,
  java: "class X { int calculate(int value){ int total=value+2; return total * 7 + 4; } }",
  kt: "fun calculate(value: Int): Int { val total = value + 2; return total * 7 + 4 }",
  py: "def calculate(value):\n    total = value + 2\n    return (total * 7) + 4\n",
  sh: 'calculate() { local value=$1; local total=$((value + 2)); echo "$((total * 7 + 4))"; }',
};
for (const [ext, source] of Object.entries(fixtures)) {
  await test(
    ext + " exact, identifier-normalized and unrelated symbols",
    () => {
      const session = reuseSession(policy);
      const left = { ...a, files: { ["a." + ext]: source } };
      const right = (text: string) => ({ ...b, files: { ["b." + ext]: text } });
      const result = session.scan([left, right(source)]);
      assert.equal(result.matches[0]?.method, "exact-tokens");
      assert.equal(result.matches[0].opportunity, "existing-package");
      assert.doesNotMatch(
        JSON.stringify(result),
        /calculate|total|[a-f0-9]{64}/,
      );
      const renamed = source.replaceAll("total", "amount");
      assert.equal(
        session.scan([left, right(renamed)]).matches[0]?.method,
        "renamed-identifiers",
      );
      assert.deepEqual(
        session.scan([left, right(source.replace("7", "8"))]).matches,
        [],
      );
    },
  );
}
const files = {
  "a.ts": fixtures.ts,
  "vendor/skip.js": "??",
  "tiny.js": "function empty(){}",
};
const first = { ...a, files },
  second = { ...b, files };
const denied = /^Error: Reuse evidence unavailable$/;
await test("approval applies at ingestion, comparison and every read", () => {
  const session = reuseSession(policy);
  const deltas: Partial<Snapshot>[] = [
    { org: "other" },
    { tenant: "other" },
    { branch: "other" },
    { repository: "absent" },
    { complete: false },
    { files: { "bad.ts": "function {" } },
    { files: { "bad.xyz": "x" } },
  ];
  for (const delta of deltas) {
    const bad: Snapshot = { ...second, ...delta };
    assert.throws(() => session.scan([first, bad]), denied);
  }
  assert.throws(
    () => session.scan([first, second], AbortSignal.abort()),
    denied,
  );
  for (const change of [
    { authorized: () => false },
    { expiresAt: 0 },
    { allow: [a] },
  ]) {
    const p = { ...policy };
    const view = reuseSession(p);
    view.scan([first, second]);
    Object.assign(p, change);
    assert.throws(view.read, denied);
    Object.assign(p, policy);
    assert.throws(view.read, denied);
  }
});
await test("only internal grants permit explicit grouping across organizations", () => {
  const other = { ...second, org: "pamirascent" };
  const grants = { ...policy, allow: [a, other] };
  assert.throws(() => reuseSession(grants).scan([first, other]), denied);
  const session = reuseSession({ ...grants, audience: "internal" });
  const result = session.scan([first, other]);
  assert.equal(result.excluded, 4);
  assert.equal(result.matches[0].opportunity, "proposed-extraction");
  const feedback = { outcome: "deferred" as const, reason: "Check API" };
  session.review(result.generation, 0, feedback);
  const moved = session.scan([
    first,
    { ...other, files: { "moved.ts": fixtures.ts } },
  ]);
  assert.deepEqual(moved.matches[0].review, feedback);
  assert.deepEqual(session.scan([first, { ...other, files: {} }]).matches, []);
  assert.equal(session.scan([first, other]).matches[0].review, undefined);
  session.purge();
  assert.throws(session.read, denied);
});

await test("[G2-652] mixed sources count exclusions and retain supported matches", () => {
  const result = reuseSession(policy).scan([
    {
      ...a,
      files: {
        "a.ts": fixtures.ts,
        "x.md": "doc",
        "y.go": "package main",
        "z.tsx": "<View/>",
      },
    },
    { ...b, files: { "b.ts": fixtures.ts } },
  ]);
  assert.equal(result.excluded, 3);
  assert.equal(result.matches.length, 1);
});
