// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the pinned Renovate engine resolves our preset and generates ranges accepted by our guardrails; no registry or repository updates.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { rules } from "../guardrails/rules.js";

const { values } = parseArgs({
  options: { "renovate-bin": { type: "string" } },
});
assert.ok(values["renovate-bin"], "pass the pinned Renovate executable");
// Renovate does not publish a configuration-testing API. Reuse its pinned implementation instead of duplicating
// preset merging, package-rule matching or npm range generation in this regression check.
const dist = dirname(realpathSync(values["renovate-bin"]));
const { resolveConfigPresets } = await import(
  pathToFileURL(join(dist, "config/presets/index.js")).href
);
const { applyPackageRules } = await import(
  pathToFileURL(join(dist, "util/package-rules/index.js")).href
);
const { api } = await import(
  pathToFileURL(join(dist, "modules/versioning/npm/index.js")).href
);
const preset = JSON.parse(
  readFileSync(new URL("../default.json", import.meta.url), "utf8"),
);
const { config } = await resolveConfigPresets(preset);
for (const depType of ["dependencies", "devDependencies"]) {
  for (const name of [
    "@pamirascent/code-governance",
    "@buildproveship/test-management",
    "eslint",
  ]) {
    const effective = await applyPackageRules({
      ...config,
      depName: name,
      packageName: name,
      depType,
      manager: "npm",
      datasource: "npm",
    });
    // Internal packages, code-governance included, keep caret ranges (AGENTS.md: published ^ versions only); an exact
    // pin broke consumers' own guards (buildproveship scripts/shared-config.test.ts, RRDPLAT-483).
    const internal = /^@(buildproveship|pamirascent)\//.test(name);
    assert.equal(
      effective.rangeStrategy,
      internal ? "bump" : "pin",
      `${name} in ${depType}`,
    );
    for (const newVersion of ["1.2.4", "1.3.0", "2.0.0"]) {
      const version = api.getNewValue({
        currentValue: internal ? "^1.2.3" : "1.2.3",
        currentVersion: "1.2.3",
        rangeStrategy: effective.rangeStrategy,
        newVersion,
      });
      assert.equal(version, internal ? `^${newVersion}` : newVersion);
      const packageText = JSON.stringify({ [depType]: { [name]: version } });
      const repo = {
        paths: ["package.json"],
        tracked: ["package.json"],
        read: () => packageText,
      };
      assert.deepEqual(
        rules.flatMap((rule) => rule(repo, {})),
        [],
        `${name}: ${version}`,
      );
    }
  }
}
// The Node.js runtime keeps its ranges: .nvmrc names the major every workflow reads and engines name the supported
// majors, so a patch release changes neither (Renovate's pin turned "22" into "v22.23.5" and broke both).
const { api: node } = await import(
  pathToFileURL(join(dist, "modules/versioning/node/index.js")).href
);
const runtimeCases = [
  {
    manager: "nvm",
    depType: undefined,
    currentValue: "22",
    newVersion: "22.23.5",
  },
  {
    manager: "npm",
    depType: "engines",
    currentValue: "^22.13.0 || ^24.0.0",
    newVersion: "24.23.0",
  },
  {
    manager: "npm",
    depType: "engines",
    currentValue: ">=22",
    newVersion: "26.14.0",
  },
];
for (const { manager, depType, currentValue, newVersion } of runtimeCases) {
  const effective = await applyPackageRules({
    ...config,
    depName: "node",
    packageName: "node",
    depType,
    manager,
    datasource: "node-version",
  });
  assert.equal(effective.rangeStrategy, "replace", `node in ${manager}`);
  // "replace" proposes no update while the new release still satisfies the range (Renovate's lookup skips it).
  assert.ok(
    node.matches(newVersion, currentValue),
    `node ${currentValue} still covers ${newVersion}`,
  );
}
// Our own releases (RRDPLAT-40): the package and the shared-workflow tag open their pin PR at once.
for (const [manager, datasource, name] of [
  ["npm", "npm", "@pamirascent/code-governance"],
  ["github-actions", "github-tags", "pamirascent/code-governance"],
]) {
  for (const updateType of ["patch", "minor", "major", "digest"]) {
    const effective = await applyPackageRules({
      ...config,
      depName: name,
      packageName: name,
      depType: manager === "npm" ? "devDependencies" : "action",
      manager,
      datasource,
      repository: "buildproveship/buildproveship",
      updateType,
    });
    const where = `${name} (${manager}, ${updateType})`;
    assert.equal(effective.groupName, "code-governance release", where);
    assert.deepEqual(effective.schedule, ["at any time"], where);
    assert.equal(effective.minimumReleaseAge, null, where);
    assert.equal(effective.automerge, updateType !== "major", where);
    assert.equal(effective.dependencyDashboardApproval, false, where);
    // A shared-workflow tag stays a tag (`@vX.Y.Z`) where the caller wrote a tag: consumers guard that form.
    assert.equal(effective.pinDigests, false, where);
  }
}
// Exercise rule order with the pinned engine. Security alerts are marked by Renovate
// before the final update-type pass. A global vulnerabilityAlerts.automerge would
// force that value even for unprotected consumers and governance itself.
const protectedRepos = new Set([
  "buildproveship/buildproveship",
  "buildproveship/frontend-ui",
  "buildproveship/test-management",
  "buildproveship/test-data-management",
  "buildproveship/universal-api-framework",
  "buildproveship/universal-playwright-framework",
  "buildproveship/buildproveship-product-tests",
  "buildproveship/continuous-deployment",
  "buildproveship/universal-appium-framework",
]);
for (const repository of [
  ...protectedRepos,
  "buildproveship/package-publisher",
  "pamirascent/code-governance",
  "unknown/consumer",
]) {
  const audited = protectedRepos.has(repository);
  for (const updateType of [
    "minor",
    "patch",
    "pin",
    "digest",
    "pinDigest",
    "major",
    "lockFileMaintenance",
  ]) {
    for (const isVulnerabilityAlert of [false, true]) {
      const action = updateType.includes("igest");
      const name = action ? "actions/checkout" : "typescript";
      const result = await applyPackageRules({
        ...config,
        repository,
        updateType,
        isVulnerabilityAlert,
        packageName: name,
        depName: name,
        manager: action ? "github-actions" : "npm",
        datasource: action ? "github-tags" : "npm",
        force: isVulnerabilityAlert ? config.vulnerabilityAlerts : {},
      });
      const eligible =
        isVulnerabilityAlert ||
        !["major", "lockFileMaintenance"].includes(updateType);
      assert.equal(
        result.automerge,
        audited && eligible,
        JSON.stringify({ repository, updateType, isVulnerabilityAlert }),
      );
      assert.equal(
        result.rebaseWhen,
        audited && eligible ? "behind-base-branch" : "conflicted",
      );
      if (!action) assert.equal(result.allowedVersions, "<6.1.0");
    }
  }
}
console.log(
  "Renovate policy: internal caret ranges and external pins pass the actual guardrails (18 cases); Node.js runtime ranges stay ranges (3 cases); code-governance releases open their pin PR at once (8 cases).",
);
