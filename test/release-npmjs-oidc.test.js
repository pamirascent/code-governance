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
  assert.equal(
    JSON.stringify(workflow)
      .replaceAll("unset NODE_AUTH_TOKEN NPM_TOKEN", "")
      .includes("NPM_TOKEN"),
    false,
    "Only the explicit token cleanup may reference NPM_TOKEN",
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
  const backfillStep = backfill.steps.find(
    (/** @type {{ name?: string }} */ step) =>
      step.name ===
      "Publish backfilled tarball to npmjs.org (OIDC Trusted Publishing)",
  );
  assert.ok(backfillStep);
  for (const step of [npmStep, backfillStep]) {
    assert.equal(step.env?.NPM_CONFIG_USERCONFIG, "/dev/null");
    assert.equal(step.env?.NODE_AUTH_TOKEN, undefined);
    const run = step.run ?? "";
    assert.match(
      run,
      /cd "\$RUNNER_TEMP\/package"\s+unset NODE_AUTH_TOKEN NPM_TOKEN\s/,
    );
    assert.match(run, /ACTIONS_ID_TOKEN_REQUEST_URL:\?/);
    assert.match(run, /ACTIONS_ID_TOKEN_REQUEST_TOKEN:\?/);
    assert.match(
      run,
      /npm publish \.\/\*\.tgz --registry https:\/\/registry\.npmjs\.org --access public --provenance --loglevel=verbose/,
    );
    assert.ok(
      run.indexOf("unset NODE_AUTH_TOKEN") < run.indexOf("npm publish"),
    );
  }
  const backfillText = JSON.stringify(backfill);
  const stepRun = (/** @type {string} */ name) =>
    backfill.steps.find(
      (/** @type {{ name?: string }} */ step) => step.name === name,
    )?.run ?? "";
  const ancestry = stepRun("Verify existing tag belongs to main");
  assert.ok(
    ancestry.includes(
      'tag_commit=$(git rev-parse --verify "refs/tags/$TAG^{commit}")',
    ),
  );
  assert.match(
    ancestry,
    /git merge-base --is-ancestor "\$tag_commit" "\$main_commit"\s+echo "TAG_COMMIT=\$tag_commit" >> "\$GITHUB_ENV"/,
  );
  const verify = stepRun("Verify tarball build attestation")
    .replace(/\s*\\\n\s*/g, " ")
    .trim();
  assert.equal(
    verify,
    'gh attestation verify "$RUNNER_TEMP"/package/*.tgz --repo "$GITHUB_REPOSITORY" --signer-workflow "$GITHUB_REPOSITORY/.github/workflows/release.yml" --source-ref "refs/heads/main" --source-digest "$TAG_COMMIT"',
  );
  assert.match(
    stepRun(
      "Publish backfilled tarball to npmjs.org (OIDC Trusted Publishing)",
    ),
    /^\s*GITHUB_SHA="\$TAG_COMMIT" npm publish .* --provenance --loglevel=verbose --tag backfill\s/m,
  );
  assert.match(backfillText, /@pamirascent\/code-governance/);
});
