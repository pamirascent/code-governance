// Classification: integration; synthetic package/config fixtures; Not Reviewed.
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

test("the Renovate preset groups ui-web and tokens updates and never automerges them (no pull-request CI), and the whole preset is monthly with automerge off", async () => {
  /** @type {{ schedule: string[]; automerge: boolean; platformAutomerge: boolean; extends: string[]; packageRules: { groupName?: string; schedule?: string[]; automerge?: boolean; matchPackageNames?: string[] }[] }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  const rule = preset.packageRules.find((r) => r.groupName === "design system");
  assert.deepEqual(rule?.matchPackageNames, [
    "@buildproveship/ui-web",
    "@buildproveship/tokens",
  ]);
  assert.equal(rule.automerge, false);
  assert.deepEqual(preset.schedule, [
    "before 6am on the first day of the month",
  ]);
  assert.equal(preset.automerge, false);
  assert.equal(preset.platformAutomerge, false);
  assert.ok(preset.extends.includes("helpers:pinGitHubActionDigests"));
  // Nothing may switch automerge back on: no package rule sets it to true.
  assert.deepEqual(
    preset.packageRules.filter((r) => r.automerge === true),
    [],
  );
});

test("Renovate security fixes open weekly, never at any time, and are never automerged (owner decision, 2 Dec 2026)", async () => {
  /** @type {{ schedule: string[]; vulnerabilityAlerts: { enabled: boolean; schedule: string[]; automerge: boolean } }} */
  const preset = JSON.parse(
    await readFile(new URL("../default.json", import.meta.url), "utf8"),
  );
  assert.equal(preset.vulnerabilityAlerts.enabled, true);
  assert.deepEqual(preset.vulnerabilityAlerts.schedule, [
    "before 6am on monday",
  ]);
  assert.equal(preset.vulnerabilityAlerts.automerge, false);
  assert.notDeepEqual(preset.vulnerabilityAlerts.schedule, preset.schedule);
});
