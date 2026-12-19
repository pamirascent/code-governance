import ts from "typescript";
import { Parser } from "htmlparser2";
import { parse, walk, lineLocator } from "./syntax.js";
import { matches, skillCopies, testGlobs } from "./shared.js";

// Reviewed copy policy. Human review actions and evidence summaries remain valid.
const claims = [
  /\b(?:approved for release|cleared to ship|safe to release|green light to ship|release approved)\b/iu,
  /\b(?:buildproveShip|release\s*ready|bps)\s+(?:has\s+|will\s+|automatically\s+)?(?:approves?|approved|authori[sz]es?|clears?|cleared|signs off on)\b/iu,
  /\b(?:approved|authori[sz]ed|cleared|signed off) by (?:buildproveship|release\s*ready|bps)\b/iu,
];

/** @param {string} copy */
function impliesApproval(copy) {
  const text = copy.replace(/<[^<>]{1,200}>/gu, " ").replace(/\s+/gu, " ");
  const neutral = text
    .replace(
      /\b(?:release approved|approved for release|cleared to ship) by (?:the )?(?:owner|reviewer|human)\b/giu,
      "",
    )
    .replace(
      /\b(?:not|never) (?:approved|cleared|signed off|authorized) by\b/giu,
      "",
    );
  return claims.some((pattern) =>
    pattern.test(
      neutral.replace(
        /\b(?:not|never) (?:approved for release|cleared to ship|safe to release)\b/giu,
        "",
      ),
    ),
  );
}

/** @param {unknown} input */
function record(input) {
  return input && typeof input === "object" && !Array.isArray(input)
    ? /** @type {Record<string,unknown>} */ (input)
    : {};
}

/** Machine-readable evidence on list, table and repeated-card proposals.
 * @param {unknown} input */
function resilienceErrors(input) {
  const screen = record(input);
  if (
    !["list", "table", "repeated-card", "cards"].includes(
      String(screen.kind ?? screen.type).toLowerCase(),
    )
  )
    return [];
  const states = Array.isArray(screen.states)
    ? screen.states.map((value) => String(value).toLowerCase())
    : [];
  const errors = [];
  for (const state of ["empty", "many", "long text"])
    if (!states.includes(state)) errors.push(state);
  if (screen.totalCount !== true) errors.push("total count");
  if (screen.search !== true && screen.filter !== true)
    errors.push("search or filter");
  if (screen.pagination !== true && screen.virtualization !== true)
    errors.push("pagination or virtualization");
  const stress = record(screen.stress);
  if (!Number.isSafeInteger(stress.rows) || Number(stress.rows) < 2000)
    errors.push("2,000 rows");
  if (
    !Number.isSafeInteger(stress.titleLength) ||
    Number(stress.titleLength) < 300
  )
    errors.push("300-character titles");
  if (stress.width !== 390 || stress.horizontalOverflow !== false)
    errors.push("no overflow at 390px");
  if (stress.maxLines !== 1 && stress.maxLines !== 2)
    errors.push("at most two lines");
  return errors;
}

/** @type {import("./shared.js").Rule} */
export function screenPolicy(repo, config) {
  const paths = config.designSystem?.paths ?? [];
  /** @type {import("./shared.js").Finding[]} */
  const findings = [];
  if (config.designSystem?.respectfulCopyTone) {
    for (const finding of respectfulCopyTone(repo, config))
      findings.push(finding);
  }
  for (const path of repo.paths) {
    if (
      !matches(path, paths) ||
      matches(path, testGlobs) ||
      matches(path, skillCopies) ||
      !matches(path, "**/*.{ts,tsx,js,jsx,html,md,json,vue,svelte}")
    )
      continue;
    const source = repo.read(path);
    if (impliesApproval(source))
      findings.push({
        rule: "release-approval-copy",
        path,
        line: 0,
        message: "Show evidence and leave the release decision to a person.",
      });
    if (!path.endsWith(".json")) continue;
    try {
      const value = JSON.parse(source);
      const screens = Array.isArray(value)
        ? value
        : Array.isArray(value?.screens)
          ? value.screens
          : [value];
      for (const screen of screens) {
        const errors = resilienceErrors(screen);
        if (errors.length)
          findings.push({
            rule: "data-resilience",
            path,
            line: 0,
            message: "Missing screen evidence for " + errors.join(", "),
          });
      }
    } catch {
      findings.push({
        rule: "data-resilience",
        path,
        line: 0,
        message: "Invalid screen JSON",
      });
    }
  }
  return findings;
}

const toneRules = [
  {
    id: "patronizing-audience",
    pattern:
      /\b(?:for\s+the\s+masses|mass-first|mass\s+front\s+door|dead-?simple|everyday\s+(?:non-technical\s+)?builders?|non-technical\s+(?:users?|builders?|founders?)|for\s+dummies|casual\s+vibe-?coders?)\b/i,
    message:
      "Remove condescending audience labels; address builders and teams respectfully.",
  },
  {
    id: "defensive-hiding",
    pattern:
      /\b(?:zero\s+scary|scary\s+(?:Git|CLI|dashboards?)|backed\s+silently|with\s+zero\s+(?:Jira|BDD)\s+jargon|no\s+Jira\s+or\s+BDD\s+syntax\s+needed)\b/i,
    message:
      "Describe what the product does positively instead of saying it hides scary tools or jargon.",
  },
  {
    id: "app-insult-or-hype",
    pattern:
      /\b(?:ugly\s+(?:mobile\s+)?(?:layouts?|screens?|UI)|messy\s+(?:app|spreadsheets?|changes?)|like\s+ChatGPT(?:'s|\u2019s)?\s+voice\s+dot)\b/i,
    message:
      "Replace app insults and third-party comparisons with neutral, concrete descriptions (e.g. 'mobile layout issues').",
  },
  {
    id: "internal-pitch-or-ticket-in-ui",
    pattern:
      /\b(?:Additive\s+Front\s+Door|80%\s+Vibe-?Coding\s+Cliff|RRDPLAT-\d+|RRDSCRUM-\d+|HIVE-\d+|BPSDS-\d+|Stronger\s+QA|QA\s+(?:career|community|professionals))\b/i,
    message:
      "Remove internal pitch-deck slogans, Jira keys, and QA-only slogans from customer-facing strings.",
  },
  {
    id: "internal-codename-in-copy",
    // Applied strictly inside string/JSX text literals (not import paths, routes `/api/singularity/...`, or symbols):
    pattern: /\b(?:Ask|Fix\s+with)\s+Singularity\b|^Singularity\b/i,
    message:
      "Use 'Assistant' or 'NEMO' instead of the internal 'Singularity' codename in customer-facing strings.",
  },
  {
    id: "unbalanced-mode-toggle",
    pattern:
      /\b(?:Simple\s+Vibe(?:\s+Mode)?|Pro\s+details|Pro\s+Mode|Full\s+Pro|Hide\s+Details)\b/i,
    message:
      "Use balanced disclosure labels: 'Simple mode' or 'Focused view' paired with 'View Details' or 'Engineering details'.",
  },
  {
    id: "ui-text-exclamation",
    pattern: /^[^/\n]*[A-Za-z0-9]!\s*$/mu,
    message: "Use calm punctuation for interface copy.",
  },
];

const excludedCopy = [
  ...testGlobs,
  ...skillCopies,
  "**/*.{test,spec}.*",
  "**/{tests,test,__tests__,generated}/**",
  "design/library/**",
  "docs/design/**",
  "products/design-studio/web/hub-journeys-*.ts",
];
const identifier =
  /^(?:id|className|class|style|key|src|href|path|url|route|data-.*)$/iu;

/** @param {ts.Node} node */
function codeOnly(node) {
  const parent = node.parent;
  if (
    ts.isTypeNode(parent) ||
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent)
  )
    return true;
  if (
    ts.isCallExpression(parent) &&
    (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
      parent.expression.getText() === "require")
  )
    return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  const container = ts.isJsxExpression(parent) ? parent.parent : parent;
  return (
    (ts.isJsxAttribute(container) || ts.isPropertyAssignment(container)) &&
    identifier.test(container.name.getText().replace(/["']/gu, ""))
  );
}

/** @param {string} source @param {string} path @param {(text:string, offset:number)=>void} check */
export function scanCopy(source, path, check) {
  if (matches(path, "**/*.{html,astro,md}")) {
    const body = path.endsWith(".astro")
      ? source.replace(
          /^---[ \t]*\r?\n[\s\S]*?\n---[ \t]*(?=\r?\n|$)/u,
          (front) => front.replace(/[^\n]/gu, " "),
        )
      : source;
    const parser = new Parser(
      {
        ontext(text) {
          check(text, parser.startIndex);
        },
        onattribute(name, value) {
          if (!identifier.test(name)) {
            const start = body.indexOf(value, parser.startIndex);
            check(value, start < 0 ? parser.startIndex : start);
          }
        },
      },
      { decodeEntities: false },
    );
    parser.end(body);
    return;
  }
  const file = parse(source, path);
  walk(file, (node) => {
    if (
      ts.isJsxText(node) ||
      ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
        !codeOnly(node))
    )
      check(node.text, ts.isJsxText(node) ? node.pos : node.getStart(file) + 1);
  });
}

/** @type {import("./shared.js").Rule} */
function respectfulCopyTone(repo, config) {
  /** @type {import("./shared.js").Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !matches(path, config.designSystem?.paths ?? []) ||
      matches(path, excludedCopy) ||
      !matches(path, "**/*.{ts,tsx,js,jsx,html,astro,md,json}")
    )
      continue;
    const source = repo.read(path);
    const locate = lineLocator(source);
    scanCopy(source, path, (text, offset) => {
      const copy = text.trim();
      if (/^(?:\.{0,2}\/|[a-z]+:\/\/)\S*$/iu.test(copy)) return;
      for (const { id, pattern, message } of toneRules) {
        const match = pattern.exec(copy);
        if (match)
          findings.push({
            rule: "respectful-copy-tone",
            path,
            line: locate(offset + text.indexOf(copy) + match.index),
            text: match[0],
            message: id + " — " + message,
          });
      }
    });
  }
  return findings;
}
