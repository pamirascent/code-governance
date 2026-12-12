// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: verifies package.json publishConfig and .github/workflows/release.yml OIDC Trusted Publishing configuration for registry.npmjs.org and GitHub Packages dual-publish; makes no network calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const workflow = parse(
  readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  ),
);

test("package.json publishConfig enables public access without overriding --registry", () => {
  assert.deepEqual(pkg.publishConfig, { access: "public" });
  assert.equal(
    "registry" in pkg.publishConfig,
    false,
    "publishConfig.registry must stay unset so dual-publish --registry flags work",
  );
});

test("release.yml dual-publishes to GitHub Packages and OIDC-gated public npmjs.org", () => {
  const publish = workflow.jobs?.publish;
  assert.ok(publish, "publish job must exist");
  assert.equal(publish.permissions?.["id-token"], "write");

  const steps = publish.steps ?? [];
  const ghStep = steps.find(
    (/** @type {{ name?: string }} */ s) =>
      s.name === "Publish to GitHub Packages",
  );
  assert.ok(ghStep, "Publish to GitHub Packages step must exist");
  assert.match(ghStep.run ?? "", /--registry https:\/\/npm\.pkg\.github\.com/);

  const npmStep = steps.find(
    (/** @type {{ name?: string }} */ s) =>
      s.name === "Publish to npmjs.org (OIDC Trusted Publishing)",
  );
  assert.ok(
    npmStep,
    "Publish to npmjs.org (OIDC Trusted Publishing) must exist",
  );
  assert.match(npmStep.if ?? "", /vars\.ENABLE_NPMJS_PUBLISH\s*==\s*'true'/);
  assert.equal(npmStep.env?.NPM_CONFIG_USERCONFIG, "/dev/null");
  assert.equal(npmStep.env?.NODE_AUTH_TOKEN, "");
  assert.match(npmStep.run ?? "", /cd "\$RUNNER_TEMP\/package"/);
  assert.match(npmStep.run ?? "", /--registry https:\/\/registry\.npmjs\.org/);
  assert.match(npmStep.run ?? "", /--access public/);
  assert.match(npmStep.run ?? "", /--provenance/);
  assert.equal(
    JSON.stringify(workflow).includes("NPM_TOKEN"),
    false,
    "OIDC Trusted Publishing must not use a stored NPM_TOKEN",
  );

  const noteStep = steps.find(
    (/** @type {{ name?: string }} */ s) =>
      s.name === "Note npmjs.org Trusted Publishing status",
  );
  assert.ok(noteStep, "Note npmjs.org Trusted Publishing status must exist");
  assert.match(noteStep.if ?? "", /vars\.ENABLE_NPMJS_PUBLISH\s*!=\s*'true'/);

  const backfill = workflow.jobs?.backfill_npmjs;
  assert.ok(backfill, "backfill_npmjs job must exist");
  assert.equal(backfill.permissions?.["id-token"], "write");
  assert.equal(backfill.permissions?.attestations, "read");
  assert.match(backfill.if ?? "", /inputs\.backfill_npmjs_tag/);
  const backfillText = JSON.stringify(backfill);
  assert.match(backfillText, /gh attestation verify/);
  assert.match(backfillText, /@pamirascent\/code-governance/);
});
