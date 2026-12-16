// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: lint synthetic JS, JSX, TS and TSX using the shared preset.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ESLint } from "eslint";
import { buildproveship } from "../eslint.js";

const fixtures = join(import.meta.dirname, "fixtures");

/** @param {string} dir @param {boolean} react @param {string} file @param {string} [source] */
async function ruleIds(dir, react, file, source) {
  const cwd = join(fixtures, dir);
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: buildproveship({ tsconfigRootDir: cwd, react }),
  });
  const [result] =
    source === undefined
      ? await eslint.lintFiles([file])
      : await eslint.lintText(source, { filePath: join(cwd, file) });
  assert.ok(result);
  return result.messages.map((m) => m.ruleId ?? `fatal: ${m.message}`).sort();
}

describe("buildproveship() ESLint config", () => {
  test("requires tsconfigRootDir", () => {
    // @ts-expect-error -- the call is deliberately missing its required option.
    assert.throws(() => buildproveship({}), TypeError);
  });

  test("type-aware rules catch floating promises, any and unsafe templates", async () => {
    const ids = await ruleIds("node", false, "bad.ts");
    for (const rule of [
      "@typescript-eslint/no-explicit-any",
      "@typescript-eslint/no-floating-promises",
      "@typescript-eslint/restrict-template-expressions",
      "@typescript-eslint/require-await",
    ]) {
      assert.ok(ids.includes(rule), `${rule} missing from ${ids.join(", ")}`);
    }
  });

  test("clean code, node:test calls, numbers in templates and rest-sibling omission pass", async () => {
    assert.deepEqual(await ruleIds("node", false, "good.ts"), []);
  });

  test("React preset applies react, react-hooks and jsx-a11y", async () => {
    const source = await readFile(join(fixtures, "react", "bad.tsx"), "utf8");
    const ids = await ruleIds(
      "react",
      true,
      "bad.tsx",
      source.replace(
        'return <img src="a.png" />;',
        'return [<img src="a.png" />];',
      ),
    );
    for (const rule of [
      "@eslint-react/no-missing-key",
      "jsx-a11y-x/alt-text",
      "react-hooks/rules-of-hooks",
      "react-hooks/exhaustive-deps",
    ]) {
      assert.ok(ids.includes(rule), `${rule} missing from ${ids.join(", ")}`);
    }
  });

  test("suppressions need a rule and a reason; @ts-ignore and .only fail", async () => {
    const ids = await ruleIds("node", false, "suppressions.ts");
    for (const rule of [
      "@eslint-community/eslint-comments/require-description",
      "@eslint-community/eslint-comments/no-unlimited-disable",
      "@typescript-eslint/ban-ts-comment",
      "no-only-tests/no-only-tests",
    ]) {
      assert.ok(ids.includes(rule), `${rule} missing from ${ids.join(", ")}`);
    }
    // ban-ts-comment fires twice: once for the ignore directive, once for the expect-error without a description.
    assert.equal(
      ids.filter((id) => id === "@typescript-eslint/ban-ts-comment").length,
      2,
    );
  });

  test("React rules stay off unless asked for", async () => {
    const ids = await ruleIds("react", false, "bad.tsx");
    assert.ok(
      !ids.some(
        (id) =>
          id.startsWith("jsx-a11y") ||
          id.startsWith("react") ||
          id.startsWith("@eslint-react/"),
      ),
      ids.join(", "),
    );
  });

  test("key in object with a key from input fails; literal keys and #private pass (RRDPLAT-165, P5)", async () => {
    const source = [
      "export const has = (/** @type {Record<string, number>} */ o, /** @type {string} */ k) => k in o;",
      'export const narrow = (/** @type {object} */ o) => "kind" in o;',
      "export class A { #x = 1; static is(/** @type {object} */ o) { return #x in o; } }",
      "",
    ].join("\n");
    const ids = await ruleIds("node", false, "own-keys.js", source);
    assert.deepEqual(ids, ["no-restricted-syntax"]);
  });

  test("a fixed className or aria id after a spread fails in React code; a merged one passes (RRDPLAT-165, P6)", async () => {
    const source = [
      'export const Bad = (props) => <button {...props} className="btn" />;',
      'export const Good = ({ className, ...rest }) => <button className="first" {...rest} aria-describedby={className} />;',
      "",
    ].join("\n");
    const ids = (await ruleIds("react", true, "props.jsx", source)).filter(
      (id) => id === "no-restricted-syntax",
    );
    assert.deepEqual(ids, ["no-restricted-syntax"]);
  });
});

// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: inspect resolved presets and lint a hook outside JSX.
test("[GOV-161] JSX plugins stay on JSX while TypeScript hooks remain checked", async () => {
  const cwd = join(fixtures, "react");
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: buildproveship({ tsconfigRootDir: cwd, react: true }),
  });
  for (const file of ["hook.ts", "util.js", "bad.tsx", "card.jsx"]) {
    const config = await eslint.calculateConfigForFile(file);
    for (const id of ["@eslint-react/no-missing-key", "jsx-a11y-x/alt-text"]) {
      assert.equal(
        Boolean(config.rules[id]),
        file.endsWith("x"),
        file + " " + id,
      );
    }
  }
  const ids = await ruleIds("react", true, "hook.ts");
  assert.ok(ids.includes("react-hooks/rules-of-hooks"), ids.join(","));
});

// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: keep React ownership in ESLint across both presets.
test("[GOV-161B] Oxlint does not register duplicate React or accessibility rules", async () => {
  const preset = await readFile(
    join(import.meta.dirname, "../presets/oxlint.json"),
    "utf8",
  );
  assert.doesNotMatch(
    preset,
    /"(?:@eslint-react|react(?:-hooks)?|jsx-a11y(?:-x)?)(?:\/|")/,
  );
});
