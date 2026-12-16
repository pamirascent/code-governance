// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Verify package exports, Prettier config, and Renovate preset policy invariants in default.json.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import * as prettier from "prettier";

const require = createRequire(import.meta.url);

test("Prettier resolves the shared config through the package export", async () => {
  const resolved = await prettier.resolveConfig(import.meta.filename);
  assert.equal(resolved?.singleQuote, false);
  assert.equal(resolved?.trailingComma, "all");
  const formatted = await prettier.format("const a = {b:'c'}", {
    ...resolved,
    parser: "babel",
  });
  assert.equal(formatted, 'const a = { b: "c" };\n');
});

test("every export target exists and the tsconfig base is strict", async () => {
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    if (typeof target === "object" && target !== null && "types" in target) {
      assert.equal(typeof target.types, "string", `${subpath} types target`);
      await access(new URL(`../${String(target.types)}`, import.meta.url));
    }
    assert.ok(
      require.resolve(`@pamirascent/code-governance${subpath.slice(1)}`),
      subpath,
    );
  }
  const tsconfig = JSON.parse(
    await readFile(new URL("../tsconfig.json", import.meta.url), "utf8"),
  );
  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.noUnusedLocals, true);
});

test("the Renovate preset pins actions and groups tooling", async () => {
  /** @type {{ extends: string[]; packageRules: { groupName?: string }[] }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  assert.ok(preset.extends.includes("helpers:pinGitHubActionDigests"));
  assert.ok(
    preset.packageRules.some(
      (rule) => rule.groupName === "code-quality tooling",
    ),
  );
});

test("the Renovate preset groups ui-web and tokens updates and defaults to manual merges outside audited repositories", async () => {
  /** @type {{ schedule: string[]; automerge: boolean; platformAutomerge: boolean; automergeType: string; automergeStrategy: string; ignoreTests: boolean; npmrc: string; extends: string[]; packageRules: { groupName?: string; schedule?: string[]; automerge?: boolean; matchPackageNames?: string[] }[] }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  const rule = preset.packageRules.find((r) => r.groupName === "design system");
  assert.deepEqual(rule?.matchPackageNames, [
    "@buildproveship/ui-web",
    "@buildproveship/tokens",
  ]);
  assert.equal(rule.automerge, undefined);
  assert.deepEqual(preset.schedule, [
    "before 6am on the first day of the month",
  ]);
  assert.equal(preset.automerge, false);
  assert.equal(preset.platformAutomerge, true);
  assert.equal(preset.automergeType, "pr");
  assert.equal(preset.automergeStrategy, "squash");
  assert.equal(preset.ignoreTests, false);
  assert.equal(
    preset.npmrc,
    "@buildproveship:registry=https://npm.pkg.github.com/",
  );
  assert.ok(preset.extends.includes("helpers:pinGitHubActionDigests"));
  assert.equal(
    preset.packageRules.filter((r) => r.automerge === true).length,
    1,
  );
});

test("Renovate security fixes retain the weekly schedule and security label", async () => {
  /** @type {{ schedule: string[]; vulnerabilityAlerts: { enabled: boolean; schedule: string[]; labels: string[] } }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  assert.equal(preset.vulnerabilityAlerts.enabled, true);
  assert.deepEqual(preset.vulnerabilityAlerts.schedule, [
    "before 6am on monday",
  ]);
  assert.deepEqual(preset.vulnerabilityAlerts.labels, ["security"]);
  assert.notDeepEqual(preset.vulnerabilityAlerts.schedule, preset.schedule);
});

test("Renovate preset enforces repository release-age windows and manual merge for code-governance releases", async () => {
  /** @type {{ minimumReleaseAge?: string; vulnerabilityAlerts?: { minimumReleaseAge?: string | null }; packageRules: { description?: string; groupName?: string; matchPackageNames?: string[]; matchRepositories?: string[]; minimumReleaseAge?: string | null; automerge?: boolean; rebaseWhen?: string }[] }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  assert.equal(preset.minimumReleaseAge, "3 days");
  assert.equal(preset.vulnerabilityAlerts?.minimumReleaseAge, null);

  const designSystemRule = preset.packageRules.find(
    (r) => r.groupName === "design system",
  );
  assert.ok(designSystemRule, "design system rule must exist");
  assert.equal(designSystemRule.minimumReleaseAge, undefined);

  const buildproveshipAgeRule = preset.packageRules.find(
    (r) =>
      Array.isArray(r.matchRepositories) &&
      r.matchRepositories.length === 1 &&
      r.matchRepositories[0] === "buildproveship/buildproveship",
  );
  assert.ok(
    buildproveshipAgeRule,
    "buildproveship/buildproveship 7-day release-age rule must exist",
  );
  assert.equal(buildproveshipAgeRule.minimumReleaseAge, "7 days");

  const allowlistIdx = preset.packageRules.findIndex(
    (r) => r.automerge === true,
  );
  const codeGovIdx = preset.packageRules.findIndex(
    (r) => r.groupName === "code-governance release",
  );
  assert.ok(allowlistIdx >= 0, "allowlist automerge rule must exist");
  assert.ok(
    codeGovIdx > allowlistIdx,
    "code-governance release rule must follow allowlist",
  );

  const codeGovRule = preset.packageRules[codeGovIdx];
  assert.equal(codeGovRule?.minimumReleaseAge, undefined);
  assert.equal(codeGovRule?.automerge, false);
  assert.equal(codeGovRule?.rebaseWhen, "conflicted");

  const allowlistRule = preset.packageRules[allowlistIdx];
  assert.ok(
    !allowlistRule?.matchRepositories?.includes(
      "buildproveship/package-publisher",
    ),
    "buildproveship/package-publisher must stay excluded from automerge allowlist",
  );
});
