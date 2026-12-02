// Shared ESLint flat config for BuildProveShip repos.
//
//   // eslint.config.js
//   import { defineConfig } from "eslint/config";
//   import { buildproveship } from "@pamirascent/code-governance/eslint";
//   export default defineConfig(
//     buildproveship({ tsconfigRootDir: import.meta.dirname, react: true }),
//     { ignores: ["generated/**"] }, // repo-specific additions, each with a reason
//   );
//
// Rule set: ESLint `recommended` on every JS/TS file; typescript-eslint `strict-type-checked` and
// `stylistic-type-checked` on every TS file (type information from the TypeScript project service);
// for React repos @eslint-react (the maintained flat-config React rule set; eslint-plugin-react 7.x
// fails under ESLint 10), eslint-plugin-react-hooks and eslint-plugin-jsx-a11y-x (the
// es-tooling port of eslint-plugin-jsx-a11y, whose 6.x line declares ESLint 9 at most);
// eslint-config-prettier last so formatting is Prettier's job alone.
//
// Suppressions (standard 2 of the buildproveship-code-quality skill): every eslint-disable names its rules and carries
// `-- reason` (@eslint-community/eslint-comments), `@ts-ignore`/`@ts-nocheck` are banned and `@ts-expect-error` needs a
// description (@typescript-eslint/ban-ts-comment, on JS files too), and focused `.only` tests fail (no-only-tests).
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import eslintReact from "@eslint-react/eslint-plugin";
import js from "@eslint/js";
import prettier from "eslint-config-prettier/flat";
import jsxA11y from "eslint-plugin-jsx-a11y-x";
import noOnlyTests from "eslint-plugin-no-only-tests";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Build output, caches and reports that no repo should lint. */
export const defaultIgnores = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.build/**",
  "**/coverage/**",
  "**/.cache/**",
  "**/test-results/**",
  "**/playwright-report/**",
  "**/allure-results/**",
  "**/reports/**",
];

export const tsFiles = ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"];
export const jsFiles = ["**/*.js", "**/*.jsx", "**/*.mjs", "**/*.cjs"];
export const jsxFiles = ["**/*.tsx", "**/*.jsx"];

/** `_name` marks a deliberately unused binding; `{ omitted, ...rest }` drops a key from a spread. */
const unusedVars = {
  argsIgnorePattern: "^_",
  varsIgnorePattern: "^_",
  caughtErrorsIgnorePattern: "^_",
  destructuredArrayIgnorePattern: "^_",
  ignoreRestSiblings: true,
};

/** @eslint-react rules that duplicate an eslint-plugin-react-hooks rule of the same name. */
const reactHooksDuplicates =
  /** @type {import("eslint").Linter.RulesRecord} */ (
    Object.fromEntries(
      Object.keys(
        eslintReact.configs["disable-conflict-eslint-plugin-react-hooks"]
          .rules ?? {},
      ).map((rule) => [
        rule.replace(/^react-hooks\//, "@eslint-react/"),
        "off",
      ]),
    )
  );

/**
 * Rule settings every repo shares, each with its reason.
 *
 * @type {import("eslint").Linter.RulesRecord} */
const sharedTypeScriptRules = {
  "@typescript-eslint/no-unused-vars": ["error", unusedVars],
  // node:test registers describe/it/test synchronously and awaits their promises itself.
  "@typescript-eslint/no-floating-promises": [
    "error",
    {
      allowForKnownSafeCalls: [
        {
          from: "package",
          package: "node:test",
          name: [
            "describe",
            "it",
            "test",
            "suite",
            "before",
            "after",
            "beforeEach",
            "afterEach",
          ],
        },
      ],
    },
  ],
  // Numbers read naturally in messages, paths and URLs; every other type must be converted explicitly.
  "@typescript-eslint/restrict-template-expressions": [
    "error",
    {
      allowAny: false,
      allowBoolean: false,
      allowNullish: false,
      allowNumber: true,
      allowRegExp: false,
      allowNever: false,
    },
  ],
};

/**
 * Suppression rules for every JS/TS file. A disable comment says which rule and why; a TS directive says why.
 *
 * @type {import("eslint").Linter.RulesRecord} */
export const suppressionRules = {
  "@eslint-community/eslint-comments/require-description": [
    "error",
    { ignore: [] },
  ],
  "@eslint-community/eslint-comments/no-unlimited-disable": "error",
  "@eslint-community/eslint-comments/disable-enable-pair": [
    "error",
    { allowWholeFile: true },
  ],
  "@typescript-eslint/ban-ts-comment": [
    "error",
    {
      "ts-expect-error": "allow-with-description",
      "ts-ignore": true,
      "ts-nocheck": true,
      "ts-check": false,
      minimumDescriptionLength: 10,
    },
  ],
  "no-only-tests/no-only-tests": [
    "error",
    {
      block: ["describe", "it", "test", "suite", "context", "Scenario"],
      focus: ["only"],
      fix: false,
    },
  ],
};

/**
 * 28 Nov 2026 review (RRDPLAT-165, P5): `key in object` with a key from input also finds inherited keys
 * (`"toString" in registry`), so a lookup on a plain object uses `Object.hasOwn` or a `Map`. A literal key on the left
 * (type narrowing) and `#private in object` are allowed.
 */
export const ownKeySyntax = [
  {
    selector:
      'BinaryExpression[operator="in"]:not([left.type="Literal"]):not([left.type="PrivateIdentifier"])',
    message:
      "`key in object` also matches inherited keys such as toString: use Object.hasOwn(object, key) or a Map",
  },
];

/**
 * 28 Nov 2026 review (RRDPLAT-165, P6): a fixed `className`, `style` or `aria-describedby`/`aria-labelledby` written
 * after a spread replaces the caller's value, so a component merges them (`cx(props.className, …)`) or writes them
 * first. An expression value is taken to be the merge, as is a second spread of an already merged object.
 */
export const callerPropSyntax = [
  {
    selector:
      'JSXOpeningElement > JSXSpreadAttribute ~ JSXAttribute[name.name=/^(?:className|style|aria-describedby|aria-labelledby)$/]:matches([value.type="Literal"], [value.expression.type="Literal"], [value.expression.type="ObjectExpression"])',
    message:
      "this fixed prop after a spread replaces the caller's value: merge them (cx(props.className, …), joined ids) or put it before the spread",
  },
];

/**
 * RRDSCRUM-963 (owner, 2 Dec 2026): ui-web keeps every old component look under `@buildproveship/ui-web/legacy` (an
 * `XLegacy` export) or behind a `legacy` prop, so nothing is ever deleted. Product application code builds on the
 * Recommended components only, so importing the subpath or passing `legacy` is an error there.
 */
export const legacyImportPatterns = [
  {
    group: ["@buildproveship/ui-web/legacy", "@buildproveship/ui-web/legacy/*"],
    message:
      "`@buildproveship/ui-web/legacy` is for the library's own catalogue: use the Recommended component from `@buildproveship/ui-web` instead",
  },
];

export const legacySyntax = [
  {
    selector: "JSXAttribute[name.name='legacy']",
    message:
      "the `legacy` prop is deprecated and renders the old look: remove it and use the Recommended (default) look of the component",
  },
];

/**
 * Where the legacy gate does not apply: the ui-web library itself, its catalogue, tests and end-to-end specs.
 * A repo adds its own with `legacyGate.ignores`.
 */
export const legacyGateIgnores = [
  "**/packages/ui-web/**",
  "packages/ui-web/**",
  "**/catalogue/**",
  "**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
  "**/{test,tests,__tests__,e2e}/**",
];

/**
 * @typedef {object} LegacyGateAllowance
 * @property {string[]} files Globs of files that already use the legacy import or prop (the baseline).
 * @property {string} reason Why the file may still use it, and the Jira key that removes it.
 */

/**
 * @typedef {object} LegacyGateOptions
 * @property {string[]} [ignores] Extra globs the gate skips, beside {@link legacyGateIgnores}.
 * @property {LegacyGateAllowance[]} [allowed] The baseline: files listed here keep passing. An entry is removed in the
 *   change that removes its last use; a new file never joins the list.
 */

/**
 * @param {LegacyGateAllowance[]} allowed
 */
function checkLegacyAllowed(allowed) {
  for (const entry of allowed) {
    const files = /** @type {unknown} */ (entry.files);
    if (
      !Array.isArray(files) ||
      files.length === 0 ||
      files.some((f) => typeof f !== "string" || f === "")
    ) {
      throw new TypeError(
        "buildproveship(): each legacyGate.allowed entry needs a non-empty files array of globs",
      );
    }
    if (typeof entry.reason !== "string" || entry.reason.trim().length < 10) {
      throw new TypeError(
        "buildproveship(): each legacyGate.allowed entry needs a reason that names why and the ticket that removes it",
      );
    }
  }
}

/**
 * @typedef {object} BuildproveshipOptions
 * @property {string} tsconfigRootDir Directory the TypeScript project service resolves tsconfig files from
 *   (pass `import.meta.dirname`).
 * @property {boolean} [react] Add the React presets (react, react-hooks, jsx-a11y) and browser globals.
 * @property {boolean} [browser] Add browser globals without the React presets.
 * @property {string[]} [allowDefaultProject] Files outside every tsconfig (such as `eslint.config.js`) that the
 *   project service may type-check with default options. Globs, at most 8 by typescript-eslint's limit.
 * @property {string[]} [project] Explicit tsconfig files instead of the project service, for repos whose files
 *   belong to tsconfigs the service cannot discover (any name other than `tsconfig.json`).
 * @property {LegacyGateOptions} [legacyGate] Error-level ban on `@buildproveship/ui-web/legacy` and the `legacy` prop
 *   in product application code (RRDSCRUM-963), with the baseline of files that already use them.
 */

/**
 * The shared configuration as a list of flat-config objects.
 *
 * @param {BuildproveshipOptions} options
 * @returns {import("eslint").Linter.Config[]}
 */
export function buildproveship(options) {
  if (!options || typeof options.tsconfigRootDir !== "string") {
    throw new TypeError(
      "buildproveship(): pass { tsconfigRootDir: import.meta.dirname }",
    );
  }
  const {
    tsconfigRootDir,
    react = false,
    browser = react,
    allowDefaultProject = [],
    project,
    legacyGate = {},
  } = options;
  const legacyAllowed = legacyGate.allowed ?? [];
  checkLegacyAllowed(legacyAllowed);
  const syntaxBase = react
    ? [...ownKeySyntax, ...callerPropSyntax]
    : ownKeySyntax;
  const typeInformation = project
    ? { project, tsconfigRootDir }
    : {
        projectService:
          allowDefaultProject.length > 0 ? { allowDefaultProject } : true,
        tsconfigRootDir,
      };

  return defineConfig(
    { name: "buildproveship/ignores", ignores: defaultIgnores },
    {
      name: "buildproveship/base",
      files: [...jsFiles, ...tsFiles],
      extends: [js.configs.recommended],
      linterOptions: {
        reportUnusedDisableDirectives: "error",
        reportUnusedInlineConfigs: "error",
      },
      languageOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        globals: { ...globals.node, ...(browser ? globals.browser : {}) },
      },
      rules: { "no-unused-vars": ["error", unusedVars] },
    },
    {
      name: "buildproveship/commonjs",
      files: ["**/*.cjs", "**/*.cts"],
      languageOptions: { sourceType: "commonjs" },
    },
    {
      name: "buildproveship/typescript",
      files: tsFiles,
      extends: [
        tseslint.configs.strictTypeChecked,
        tseslint.configs.stylisticTypeChecked,
      ],
      languageOptions: {
        parserOptions: typeInformation,
      },
      rules: sharedTypeScriptRules,
    },
    {
      name: "buildproveship/own-keys",
      files: [...jsFiles, ...tsFiles],
      rules: { "no-restricted-syntax": ["error", ...ownKeySyntax] },
    },
    {
      name: "buildproveship/suppressions",
      files: [...jsFiles, ...tsFiles],
      extends: [eslintComments.recommended],
      plugins: {
        "@typescript-eslint": tseslint.plugin,
        "no-only-tests": noOnlyTests,
      },
      rules: suppressionRules,
    },
    react
      ? [
          {
            name: "buildproveship/react",
            files: [...jsxFiles, ...tsFiles, ...jsFiles],
            extends: [
              reactHooks.configs.flat["recommended-latest"],
              jsxA11y.configs.recommended,
            ],
          },
          {
            name: "buildproveship/react-javascript",
            files: jsFiles,
            extends: [eslintReact.configs.recommended],
          },
          {
            name: "buildproveship/react-typescript",
            files: tsFiles,
            extends: [eslintReact.configs["recommended-type-checked"]],
          },
          {
            // eslint-plugin-react-hooks (the React team's rules) owns the hooks rules, so @eslint-react's
            // same-named copies are turned off. The list comes from @eslint-react's own conflict map.
            name: "buildproveship/react-hooks-owner",
            files: [...jsFiles, ...tsFiles],
            rules: reactHooksDuplicates,
          },
          {
            // One no-restricted-syntax entry replaces another, so the React one carries both lists.
            name: "buildproveship/react-caller-props",
            files: [...jsFiles, ...tsFiles],
            rules: {
              "no-restricted-syntax": [
                "error",
                ...ownKeySyntax,
                ...callerPropSyntax,
              ],
            },
          },
        ]
      : [],
    {
      // One no-restricted-syntax entry replaces another, so the legacy gate repeats the lists above.
      name: "buildproveship/legacy-gate",
      files: [...jsFiles, ...tsFiles],
      ignores: [...legacyGateIgnores, ...(legacyGate.ignores ?? [])],
      rules: {
        "no-restricted-imports": ["error", { patterns: legacyImportPatterns }],
        "no-restricted-syntax": ["error", ...syntaxBase, ...legacySyntax],
      },
    },
    // The baseline: listed files keep passing until their last use is removed.
    legacyAllowed.map((entry, index) => ({
      name: `buildproveship/legacy-gate-baseline-${String(index)}`,
      files: entry.files,
      rules: {
        "no-restricted-imports": "off",
        "no-restricted-syntax": ["error", ...syntaxBase],
      },
    })),
    prettier,
  );
}
