// Dependency-free shared helpers, globs, and JSDoc types for guardrail rule modules.
import { minimatch } from "minimatch";

/**
 * @typedef {object} Finding
 * @property {string} rule
 * @property {string} path repo-relative, forward slashes
 * @property {number} line 1-based; 0 when the finding is about the whole file
 * @property {"warning"} [severity] printed but never fails the check; for a rule in its warn-only first release
 * @property {string} message
 * @property {string} [text] the offending line, used by allowlist `match`
 */

/**
 * @typedef {object} RepoFiles
 * @property {string[]} paths every tracked or unignored file, repo-relative
 * @property {string[]} tracked every path in the git index, repo-relative (not filtered by the working tree)
 * @property {(path: string) => string} read
 */

/** @typedef {import("./index.js").GuardrailsConfig} GuardrailsConfig */

/** @typedef {(repo: RepoFiles, config: GuardrailsConfig) => Finding[]} Rule */

export const sourceGlob = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,py}";
export const testGlobs = [
  "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "**/{test,tests,__tests__,e2e}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
];

/** @param {string} path */
export function acceptanceTest(path) {
  return (
    /(?:^|\/)acceptance\//.test(path) ||
    /(?:^|[/.])acceptance\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path)
  );
}

/** @param {string} path */
export function evidenceTest(path) {
  return (
    /\.[cm]?[jt]sx?$/.test(path) &&
    !path.endsWith(".d.ts") &&
    (acceptanceTest(path) || /\.(test|spec)\.[^.]+$/.test(path))
  );
}

/** Paths no rule scans: dependencies and build output. */
export const alwaysExcluded = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.build/**",
  "**/coverage/**",
  "**/.venv/**",
  "**/__pycache__/**",
];

const retiredBrand = ["release", "ready"].join("");

/** The skill's own text names every marker it forbids; skill-drift checks it instead. */
export const skillCopies = [
  `skills/${retiredBrand}-{code-quality,design-guardrails}/**`,
  `.claude/skills/${retiredBrand}-{code-quality,design-guardrails}/**`,
  "skills/buildproveship-code-quality/**",
  ".claude/skills/buildproveship-code-quality/**",
  ".claude/hooks/no-bypass.js",
];

/** Generated sources the line limit and jscpd never count; a repo adds its own in `fileLength.generated`, each with a reason. */
const defaultGeneratedGlobs = [
  "**/generated/**",
  "**/__generated__/**",
  "**/generated.*",
  "**/*.generated.*",
  "**/*.gen.*",
  "**/*.min.{js,mjs,cjs}",
];

/**
 * Globs of generated sources: the built-in ones plus the repo's `fileLength.generated` entries.
 *
 * @param {{ fileLength?: { generated?: { path: string }[] } }} config
 */
export function generatedGlobs(config) {
  return [
    ...defaultGeneratedGlobs,
    ...(config.fileLength?.generated ?? []).map((entry) => entry.path),
  ];
}

/**
 * @param {string} path
 * @param {string | string[]} globs
 */
export function matches(path, globs) {
  return (Array.isArray(globs) ? globs : [globs]).some((glob) =>
    minimatch(path, glob, { dot: true }),
  );
}

/**
 * Report each line of every file under `globs` that matches one of `patterns`.
 *
 * @param {RepoFiles} repo
 * @param {string | string[]} globs
 * @param {{ rule: string; pattern: RegExp; message: string; maxLineLength?: number }[]} patterns `maxLineLength`: lines
 *   longer than this are not tested (a pattern with several `[^\n]*` backtracks cubically on a generated 35,000-character line)
 * @returns {Finding[]}
 */
export function scanLines(repo, globs, patterns) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, globs) && !matches(p, skillCopies),
  )) {
    const lines = repo.read(path).split("\n");
    lines.forEach((text, index) => {
      for (const { rule, pattern, message, maxLineLength } of patterns) {
        if (maxLineLength !== undefined && text.length > maxLineLength)
          continue;
        if (pattern.test(text)) {
          findings.push({ rule, path, line: index + 1, message, text });
        }
      }
    });
  }
  return findings;
}
