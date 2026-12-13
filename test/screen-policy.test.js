// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: proposal evidence, copy and repository templates through local policy functions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { screenPolicy } from "../guardrails/screen-policy.js";
import { settings, checkUses } from "../scripts/repository-settings.js";

/** @param {string} source @param {string} [path] */
function scan(source, path = "design/proposal.json") {
  return screenPolicy(
    { paths: [path], tracked: [path], read: () => source },
    { designSystem: { paths: ["design/**"] } },
  );
}

test("copy leaves the decision with the owner", () => {
  for (const text of [
    "BuildProveShip approves the release",
    "BuildProveShip has cleared this release",
    "BuildProveShip will approve the release",
    "Approved for release",
    "Cleared to ship",
    "Release" + "Ready approves",
    "Release approved by BuildProveShip",
  ]) {
    assert.equal(
      scan(text, "design/app.tsx")[0]?.rule,
      "release-approval-copy",
    );
  }
  for (const text of [
    "Release approved by the owner",
    "Not approved by BuildProveShip",
    "Owner review required",
    "BuildProveShip does not approve releases",
    "Not approved for release",
    "Approve release",
  ]) {
    assert.deepEqual(scan(text, "design/screen.html"), []);
  }
});
test("all collection screens need stress evidence and navigation", () => {
  const stress = {
    rows: 2000,
    titleLength: 300,
    width: 390,
    horizontalOverflow: false,
    maxLines: 2,
  };
  for (const kind of ["list", "table", "repeated-card"]) {
    const screen = {
      kind,
      states: ["Empty", "Many", "Long text"],
      totalCount: true,
      search: true,
      virtualization: true,
      stress,
    };
    assert.deepEqual(scan(JSON.stringify(screen)), []);
    assert.deepEqual(
      scan(
        JSON.stringify({ ...screen, virtualization: false, pagination: true }),
      ),
      [],
    );
    for (const change of [
      { states: ["Empty"] },
      { totalCount: false },
      { search: false },
      { virtualization: false },
      { stress: { ...stress, rows: 1999 } },
      { stress: { ...stress, horizontalOverflow: true } },
      { stress: { ...stress, maxLines: 3 } },
    ]) {
      assert.equal(
        scan(JSON.stringify({ screens: [{ ...screen, ...change }] }))[0]?.rule,
        "data-resilience",
      );
    }
  }
});
test("workflow owners and presets follow scoped package identity", () => {
  const cfg = settings("@pamirascent/code-governance");
  assert.equal(cfg.consumer.extends[0], "github>" + cfg.slug);
  assert.doesNotThrow(() =>
    checkUses("uses: " + cfg.slug + "/.github/actions/install@v1", cfg.slug),
  );
  assert.throws(
    () =>
      checkUses("jobs: [{uses: old/code-governance/workflow@v1}]", cfg.slug),
    /Stale/,
  );
});
