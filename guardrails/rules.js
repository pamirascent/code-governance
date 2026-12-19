import { productPolicy } from "./product-policy.js";
import { screenPolicy } from "./screen-policy.js";
// Static rules of buildproveship-guardrails. Each rule names the 18 Nov 2026 review findings it prevents; the skill
// (skills/buildproveship-code-quality/SKILL.md) explains the fix. Every rule is a pure function of the repo's files.
import { ar059Rules } from "./ar059-rules.js";
import { waveRules } from "./ar085-ar096-rules.js";
import { ar097Ar103Rules } from "./ar097-ar103-rules.js";
import { ar074Ar084Rules } from "./ar074-ar084-rules.js";
import { ar074Ar084WorkspaceRules } from "./ar074-ar084-workspace-rules.js";
import { ciRules } from "./ci-rules.js";
import { codePatternRules } from "./code-pattern-rules.js";
import { defectRules } from "./defect-rules.js";
import { dependencyRules } from "./dependency-rules.js";
import { designSystemBypass } from "./design-system.js";
import {
  generatedGlobs,
  matches,
  scanLines,
  skillCopies,
  sourceGlob,
} from "./shared.js";
import { tsProgramRules } from "./ts-program-rules.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./shared.js").Rule} Rule */

const months =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

/**
 * Standard 7: TDM-20, RPT-17, TM-26, OBS-17. READMEs describe the code today; history goes elsewhere.
 *
 * @type {Rule}
 */
function readmeHistory(repo) {
  return scanLines(
    repo,
    ["**/README.md", "**/readme.md"],
    [
      {
        rule: "readme-dated-history",
        pattern: new RegExp(
          `^#{1,6} .*(?:\\b20\\d\\d-\\d\\d-\\d\\d\\b|\\b\\d{1,2} ${months} 20\\d\\d\\b|\\b${months} 20\\d\\d\\b)|^\\s*(?:\\*\\*)?(?:status|as of)\\b[^\\n]{0,60}\\b(?:20\\d\\d-\\d\\d-\\d\\d|\\d{1,2} ${months} 20\\d\\d)`,
          "i",
        ),
        message:
          "dated status or history in a README: move it to CHANGELOG.md or docs/history/",
      },
      {
        rule: "readme-dated-history",
        pattern: /^#{1,6} .*\b(?:RRD|BPS)[A-Z]*-\d+\b/,
        message:
          "ticket heading in a README: move ticket history to CHANGELOG.md or docs/history/ and name the section for what the code does",
      },
    ],
  );
}

/**
 * Paths that record history: the old product name is part of the record and stays (owner ruling, 23 Nov 2026).
 * Changelogs, decision records, review findings, approval records and `docs/history/` are history, not current docs.
 */
const brandHistoryPaths = [
  "**/CHANGELOG.md",
  "**/LICENSE*",
  "**/docs/history/**",
  "**/docs/decisions/**",
  "**/docs/findings/**",
  "**/docs/design/approvals.*",
  "**/docs/design/*-record.md",
  "**/docs/design/*-drafts.md",
  "**/_review/**",
];

/** A line that says it is history, or states the rename itself, may name the old product. */
const brandHistoryLine =
  /\b(?:formerly|renamed|rebrand(?:ed|ing)?|previously)\b|\(history\)/i;

/**
 * Use BuildProveShip in current Markdown prose. Historical documents keep their original wording.
 * Lowercase identifiers (`buildproveship-guardrails`, the `buildproveship()` ESLint helper) are tool names, not the brand.
 * Inline code, fenced code blocks and URLs are not prose: they quote identifiers, paths and links that the code or
 * org-reference changes rename.
 *
 * @type {Rule}
 */
function oldBrand(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, ["**/*.md", "**/*.mdx"]) &&
      !matches(p, brandHistoryPaths) &&
      !matches(p, skillCopies),
  )) {
    /** @type {string | undefined} */
    let fence;
    repo
      .read(path)
      .split(/\r\n|\r|\n/)
      .forEach((text, index) => {
        // CommonMark fences close only with the same character and at least the opening length.
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
        const run = marker?.[1];
        const info = marker?.[2] ?? "";
        if (fence) {
          if (
            run?.[0] === fence[0] &&
            run.length >= fence.length &&
            !info.trim()
          )
            fence = undefined;
          return;
        }
        if (run && (run[0] !== "`" || !info.includes("`"))) {
          fence = run;
          return;
        }
        const prose = text
          .replace(/`[^`]*`/g, " ")
          .replace(/https?:\/\/\S+/g, " ")
          .replace(/\breleaseready(?=[-/][a-z0-9]|\(\))/g, " ");
        if (
          /\brelease[ -]?ready\b/i.test(
            prose.replace(/\brelease[ -]ready\b/g, " "),
          ) &&
          !brandHistoryLine.test(prose)
        ) {
          findings.push({
            rule: "old-brand",
            path,
            line: index + 1,
            message:
              'the product is now "BuildProveShip": rename it, or mark a history line "formerly ReleaseReady" (history files are exempt)',
            text,
          });
        }
      });
  }
  return findings;
}

/**
 * macOS rewrites a tracked .DS_Store and dirties every checkout. Checks the git index (`git ls-files`), not the
 * working tree: an ignored or untracked .DS_Store is harmless, a tracked one is the problem.
 *
 * @type {Rule}
 */
function trackedDsStore(repo) {
  return repo.tracked
    .filter((path) => path.split("/").pop() === ".DS_Store")
    .map((path) => ({
      rule: "tracked-ds-store",
      path,
      line: 0,
      message:
        "tracked .DS_Store: run `git rm --cached` on it and add .DS_Store to .gitignore",
    }));
}

const buildOutputDirs = new Set(["dist", "build"]);

/**
 * Nov 2026 review: committed build output goes stale against its source and hides what was really released. One
 * finding per tracked `dist/` or `build/` folder (the outermost one), from the git index like `tracked-ds-store`.
 *
 * @type {Rule}
 */
function trackedBuildOutput(repo) {
  /** @type {Map<string, number>} */
  const folders = new Map();
  for (const path of repo.tracked) {
    const parts = path.split("/");
    const index = parts.findIndex(
      (part, i) => i < parts.length - 1 && buildOutputDirs.has(part),
    );
    if (index === -1 || parts.slice(0, index).includes("node_modules"))
      continue;
    const folder = parts.slice(0, index + 1).join("/");
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  return [...folders].map(([folder, count]) => ({
    rule: "tracked-build-output",
    path: folder,
    line: 0,
    message: `${String(count)} tracked file(s) under ${folder}/: build output comes from the build, so run \`git rm -r --cached ${folder}\` and add it to .gitignore`,
    text: folder,
  }));
}

/** Lines one source file may have when the repo sets no limit; a higher repo limit needs a reason. */
const defaultMaxLines = 1000;

/**
 * Lines in a source file, counting every line terminator the file's language recognises: CRLF, CR and LF everywhere,
 * plus U+2028 and U+2029 in JavaScript and TypeScript. A final terminator does not start a new line.
 *
 * @param {string} path
 * @param {string} text
 */
function countSourceLines(path, text) {
  if (text === "") return 0;
  const js = /\.[cm]?[jt]sx?$/.test(path);
  const terminator = js ? /\r\n|[\n\r\u2028\u2029]/ : /\r\n|[\n\r]/;
  const trailing = js ? /(?:\r\n|[\n\r\u2028\u2029])$/ : /(?:\r\n|[\n\r])$/;
  return text.replace(trailing, "").split(terminator).length;
}

/**
 * Nov 2026 review: files over ~1,000 lines mix responsibilities and defeat review. Generated files do not count.
 *
 * @type {Rule}
 */
function oversizedSourceFile(repo, config) {
  const maxLines = config.fileLength?.maxLines ?? defaultMaxLines;
  const generated = generatedGlobs(config);
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, sourceGlob) &&
      !matches(p, generated) &&
      !matches(p, skillCopies),
  )) {
    const text = repo.read(path);
    const lines = countSourceLines(path, text);
    if (lines > maxLines) {
      findings.push({
        rule: "oversized-source-file",
        path,
        line: maxLines + 1,
        message: `${String(lines)} lines, over the ${String(maxLines)}-line limit: split it by responsibility (a generated file goes in fileLength.generated with a reason)`,
      });
    }
  }
  return findings;
}

/** Every static rule, in report order. */
export const rules = [
  ...dependencyRules,
  ...ciRules,
  ...tsProgramRules,
  ...codePatternRules,
  ...defectRules,
  ...ar059Rules,
  ...ar074Ar084Rules,
  ...ar074Ar084WorkspaceRules,
  ...waveRules,
  ...ar097Ar103Rules,
  productPolicy,
  readmeHistory,
  oldBrand,
  trackedDsStore,
  trackedBuildOutput,
  oversizedSourceFile,
  designSystemBypass,
  screenPolicy,
];
