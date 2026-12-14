// Nov 2026 "defects we don't create" enforcement gaps (RRDPLAT-323) and anti-repeat defect guards (RRDPLAT-608):
// TS suppression (`@ts-nocheck`), unexplained explicit `any`, unexplained Python suppressions, `.e2e.test.*`
// classification, and real-time waits in `.component.test.*` files.
import { alwaysExcluded, matches, skillCopies } from "./shared.js";
import {
  commentsOf,
  explicitAnyLocations,
  lineLocator,
  realtimeWaitLines,
} from "./syntax.js";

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

const e2eTestGlob = "**/*.e2e.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const componentTestGlob =
  "**/*.component.{test,spec}.{tsx,ts,jsx,js,mts,cts,mjs,cjs}";
const classificationHeader =
  /^\s*(?:\/\/|\/\*+|\*)?\s*Test\s+[Cc]lassification\s*:\s*([^\n*]+)/;
const nonE2eClassMarker = /\b(?:integration|unit|component|contract)\b/i;

/**
 * RRDPLAT-608: `.e2e.test.*` files must declare `e2e` classification (never `integration` or `unit`).
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function e2eTestClassification(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, e2eTestGlob) &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...skillCopies]),
  )) {
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    if (source.trim() === "") continue;
    const lines = source.split("\n");
    const headerLines = lines.slice(0, 30);
    let foundLine = 0;
    let foundRaw = "";
    let foundValue = "";
    for (let i = 0; i < headerLines.length; i += 1) {
      const raw = headerLines[i] ?? "";
      const trimmed = raw.trim();
      if (!/^(?:\/\/|\/\*|\*)/.test(trimmed)) continue;
      const match = classificationHeader.exec(trimmed);
      if (match) {
        foundLine = i + 1;
        foundRaw = trimmed;
        foundValue = (match[1] ?? "").split(";")[0] ?? "";
        break;
      }
    }
    if (foundLine === 0) {
      findings.push({
        rule: "e2e-test-classification",
        path,
        line: 1,
        severity: "warning",
        message:
          "*.e2e test file is missing a `// Test classification: e2e` header",
        text: (lines[0] ?? "").trim(),
      });
    } else if (
      !/\be2e\b/i.test(foundValue) ||
      nonE2eClassMarker.test(foundValue)
    ) {
      findings.push({
        rule: "e2e-test-classification",
        path,
        line: foundLine,
        severity: "warning",
        message:
          "*.e2e test classification must specify `e2e` (never integration, unit, component, or contract)",
        text: foundRaw,
      });
    }
  }
  return findings;
}

/**
 * RRDPLAT-608: `.component.test.*` files must not call real-time waits (`setTimeout` / `sleep`).
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function componentTestRealtimeWait(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, componentTestGlob) &&
      !matches(p, [...alwaysExcluded, ...fixtureGlobs, ...skillCopies]),
  )) {
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    const lines = source.split("\n");
    for (const line of realtimeWaitLines(source, path)) {
      findings.push({
        rule: "component-test-realtime-wait",
        path,
        line,
        severity: "warning",
        message:
          "prohibited real-time wait (setTimeout / sleep) in .component.test file: use fake timers or observable UI/promise assertions",
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

/** Missing Nov 2026 "defects we don't create" rules (RRDPLAT-323) and anti-repeat guards (RRDPLAT-608). */
export const defectRules = [
  tsNocheck,
  unexplainedAny,
  pythonSuppressionWithoutReason,
  e2eTestClassification,
  componentTestRealtimeWait,
];
