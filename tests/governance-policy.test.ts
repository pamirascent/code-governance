/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: SBOM license decisions and reviewed exception boundaries without external services.
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluateLicenses,
  loadGate,
  parseGate,
  activeException,
  decideWithGate,
  evaluateReport,
} from "../src/quality-gate.js";
import { artefact, vulnerableReport } from "./osv-adapter-fixtures.js";

await test("BPSCQ-18 licenses include nested dependencies and deny overrides approval", () => {
  const policy = {
    allow: ["MIT", "MIT OR GPL-3.0-only"],
    deny: ["GPL-3.0-only"],
  };
  const pkg = {
    name: "demo",
    version: "1",
    licenses: [{ license: { id: "MIT" } }],
  };
  const cdx = (components: unknown[]) =>
    JSON.stringify({ bomFormat: "CycloneDX", components });
  const spdx = (packages: unknown[]) =>
    JSON.stringify({ spdxVersion: "SPDX-2.3", packages });
  assert.equal(evaluateLicenses(cdx([pkg]), policy).pass, true);
  assert.equal(
    evaluateLicenses(
      cdx([{ ...pkg, licenses: [{ expression: "MIT" }] }]),
      policy,
    ).pass,
    true,
  );
  for (const ambiguous of [
    { expression: "MIT", name: "GPL-3.0-only" },
    { license: { id: "MIT" }, expressionAlias: "GPL-3.0-only" },
    { license: { id: "MIT", expression: "GPL-3.0-only" } },
    { expression: "MIT", license: { id: "GPL-3.0-only" } },
    { license: { id: "MIT", name: "GPL-3.0-only" } },
  ])
    assert.throws(() =>
      evaluateLicenses(cdx([{ ...pkg, licenses: [ambiguous] }]), policy),
    );
  const nested = {
    ...pkg,
    components: [{ name: "dep", licenses: [{ expression: policy.allow[1] }] }],
  };
  assert.equal(
    evaluateLicenses(cdx([nested]), policy).violations[0].reason,
    "denied",
  );
  assert.equal(
    evaluateLicenses(spdx([{ name: "a", licenseDeclared: "MIT" }]), policy)
      .pass,
    true,
  );
  for (const licenseConcluded of [
    "NONE",
    "NOASSERTION",
    undefined,
    "GPL-3.0-only",
    "custom",
  ]) {
    assert.equal(
      evaluateLicenses(spdx([{ name: "a", licenseConcluded }]), policy).pass,
      false,
    );
  }
  assert.throws(() => evaluateLicenses("{}", policy));
  assert.throws(() => evaluateLicenses(cdx([{}]), policy));
});
await test("BPSCQ-6 enforces schema version and audited scoped exceptions", async () => {
  const gate = await loadGate();
  for (const change of [
    { version: "latest" },
    { requiredEnginesMustComplete: false },
    { advisoryEngines: ["osv"] },
    { disable: true },
  ])
    assert.throws(() => parseGate(JSON.stringify({ ...gate, ...change })));
  const { findings } = evaluateReport(
    { engine: "osv", artefactPath: artefact, json: vulnerableReport },
    gate,
  );
  const { ruleId, path, fingerprint } = findings[0];
  const exception = {
    schemaVersion: 1,
    tenantId: "test",
    repository: "org/repo",
    engine: "osv",
    gateVersion: gate.version,
    ruleId,
    path,
    fingerprint,
    reviewedBy: "reviewer",
    reason: "Test fixture",
    reviewedAt: "2026-12-01",
    expiresAt: "2026-12-14",
  };
  const now = new Date("2026-12-13");
  const review = {
    tenantId: "test",
    repository: "org/repo",
    reviewers: ["reviewer"],
    now,
    exceptions: [exception],
  };
  for (const change of [
    { reason: " " },
    { reviewedBy: "" },
    { expiresAt: "2026-12-13" },
    { expiresAt: "2026-02-30" },
    { revoked: true },
    { expiresAt: "2027-12-01" },
  ])
    assert.throws(() => activeException({ ...exception, ...change }, now));
  const decide = (tenantId: string) =>
    decideWithGate([{ engine: "osv", status: "completed", findings }], {
      gate,
      enforce: true,
      review: { ...review, tenantId },
    });
  assert.throws(() => decide("other"), /Unauthorized/);
  const decision = decide("test");
  assert.deepEqual(decision.exclusions, [exception]);
  assert.equal(decision.blocking, findings.length - 1);
});
