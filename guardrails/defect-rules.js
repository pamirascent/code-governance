// Nov 2026 "defects we don't create" enforcement gaps (RRDPLAT-323): @ts-nocheck, unexplained explicit `any`,
// and unexplained Python suppressions (`# type: ignore` / `# noqa`).
import { alwaysExcluded, matches, skillCopies } from "./shared.js";
import { commentsOf, explicitAnyLocations, lineLocator } from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const jsGlob = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const tsGlob = "**/*.{ts,tsx,mts,cts}";
const fixtureGlobs = [
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/testdata/**",
  "**/*.d.{ts,mts,cts}",
];
const explains = /\p{L}{3}/u;
const bareDirective =
  /^(?:eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|@ts-nocheck)\b/i;

/** @param {string} raw */
function commentHasReason(raw) {
  const body = raw.startsWith("//")
    ? raw.slice(2).trim()
    : raw.slice(2, -2).replace(/^\*+/gm, "").trim();
  if (bareDirective.test(body)) {
    const rest = body.replace(bareDirective, "").trim();
    return /^--\s+/.test(rest)
      ? explains.test(rest.replace(/^--\s+/, ""))
      : explains.test(rest);
  }
  return explains.test(body);
}

/**
 * RRDPLAT-323: `@ts-nocheck` suppresses type-checking across an entire file; fix types or use a scoped `@ts-expect-error -- reason`.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function tsNocheck(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, jsGlob) &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...skillCopies]),
  )) {
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    if (!/@ts-nocheck/.test(source)) continue;
    const locate = lineLocator(source);
    for (const { index, raw } of commentsOf(source, path)) {
      if (!/^\/\/\s*@ts-nocheck(?![\w-])/.test(raw.trim())) continue;
      findings.push({
        rule: "ts-nocheck",
        path,
        line: locate(index),
        severity: "warning",
        message:
          "@ts-nocheck disables type-checking for the whole file: fix the type errors or use a scoped @ts-expect-error with a reason",
        text: raw.trim(),
      });
    }
  }
  return findings;
}

/**
 * RRDPLAT-323: explicit `any` types require a reviewer-checkable explanation on the same line or line above.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function unexplainedAny(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, tsGlob) &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...skillCopies]),
  )) {
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    if (!/\bany\b/.test(source)) continue;
    const lines = source.split("\n");
    const { anyLines, commentsByLine } = explicitAnyLocations(source, path);
    for (const line of anyLines) {
      const sameLine = (commentsByLine.get(line) ?? []).some(commentHasReason);
      const aboveText = (lines[line - 2] ?? "").trim();
      const lineAbove =
        /^(?:\/\/|\/\*|\*)/.test(aboveText) &&
        (commentsByLine.get(line - 1) ?? []).some(commentHasReason);
      if (sameLine || lineAbove) continue;
      findings.push({
        rule: "unexplained-any",
        path,
        line,
        severity: "warning",
        message:
          "explicit `any` without a reason: use `unknown` or a specific type, or explain why on the same line or line above",
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

const pyDirective =
  /#\s*(type:\s*ignore|noqa)(?:\[[^\]]*\]|:\s*[\w, ]+)?(.*)$/i;

/**
 * RRDPLAT-323: Python `# type: ignore` and `# noqa` suppressions require a reason (`-- reason` or `# reason` or comment above).
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function pythonSuppressionWithoutReason(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, "**/*.py") &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...skillCopies]),
  )) {
    const source = repo.read(path).replace(/\r\n|\r/g, "\n");
    if (!/#\s*(?:type:\s*ignore|noqa)\b/i.test(source)) continue;
    const lines = source.split("\n");
    lines.forEach((raw, index) => {
      const match = pyDirective.exec(raw);
      if (!match) return;
      const tail = (match[2] ?? "").trim();
      const inlineReason =
        (/^(?:--|#|;)/.test(tail) || tail.length > 0) &&
        explains.test(tail.replace(/^[-#;\s]+/, ""));
      const above = (lines[index - 1] ?? "").trim();
      const aboveReason =
        above.startsWith("#") &&
        !pyDirective.test(above) &&
        explains.test(above.slice(1));
      if (inlineReason || aboveReason) return;
      findings.push({
        rule: "python-suppression-without-reason",
        path,
        line: index + 1,
        severity: "warning",
        message: `${match[1]} without a reason: fix the issue or add a reason (-- reason or comment above)`,
        text: raw.trim(),
      });
    });
  }
  return findings;
}

/** Missing Nov 2026 "defects we don't create" rules (RRDPLAT-323). */
export const defectRules = [
  tsNocheck,
  unexplainedAny,
  pythonSuppressionWithoutReason,
];
