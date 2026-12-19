/** @import ts from "typescript" */
import { typescript } from "../hooks/typescript.js";
import { iterateComments } from "ts-api-utils";

/** Tolerant syntax only: no project, type checking, configuration loading or source execution.
 * @param {string} source
 * @param {string} path
 */
export function parse(source, path) {
  const ts = typescript();
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
}

/** @param {ts.Node} node @param {(node: ts.Node) => void} visit */
export function walk(node, visit) {
  const ts = typescript();
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/**
 * Offset to 1-based line number for a text read many times: the line starts are found once and each lookup is a binary
 * search, so a rule never copies the text up to every match (RRDSCRUM-948: that peaked guardrails at 1.5 GB).
 *
 * @param {string} text
 * @returns {(offset: number) => number}
 */
export function lineLocator(text) {
  const starts = [0];
  for (
    let at = text.indexOf("\n");
    at !== -1;
    at = text.indexOf("\n", at + 1)
  ) {
    starts.push(at + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

/** @param {string} source @param {string} path */
export function commentsOf(source, path) {
  return Array.from(iterateComments(parse(source, path)), (comment) => ({
    index: comment.pos,
    raw: comment.text,
  }));
}

/** @param {ts.Expression} expression */
function terminalName(expression) {
  const ts = typescript();
  return ts.isIdentifier(expression)
    ? expression.text
    : ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : "";
}

/** @param {string} source @param {string} path */
export function skippedTestLines(source, path) {
  const ts = typescript();
  const file = parse(source, path);
  const lines = new Set();
  walk(file, (node) => {
    let skipped = false;
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      skipped = ["xit", "xdescribe", "xtest"].includes(terminalName(callee));
      if (ts.isPropertyAccessExpression(callee)) {
        skipped ||=
          ["describe", "it", "test", "suite", "context"].includes(
            terminalName(callee.expression),
          ) && ["skip", "todo"].includes(callee.name.text);
      }
    } else if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
    ) {
      const value = node.initializer;
      skipped =
        ["skip", "todo"].includes(node.name.text) &&
        (value.kind === ts.SyntaxKind.TrueKeyword ||
          ts.isStringLiteral(value) ||
          ts.isNoSubstitutionTemplateLiteral(value) ||
          ts.isTemplateExpression(value));
    }
    if (skipped)
      lines.add(
        file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      );
  });
  return [...lines];
}

/** @param {string} source @param {string} path */
export function severityLocations(source, path) {
  const ts = typescript();
  const file = parse(source, path);
  /** @type {{ start: number; end: number }[]} */
  const ranges = [];
  walk(file, (node) => {
    if (!ts.isPropertyAssignment(node) || ts.isComputedPropertyName(node.name))
      return;
    const value = ts.isArrayLiteralExpression(node.initializer)
      ? node.initializer.elements[0]
      : node.initializer;
    if (!value) return;
    const container = node.parent.parent;
    const inRules =
      ts.isObjectLiteralExpression(node.parent) &&
      ts.isPropertyAssignment(container) &&
      !ts.isComputedPropertyName(container.name) &&
      container.name.getText(file).replace(/["']/g, "") === "rules";
    const disabled = ts.isStringLiteral(value)
      ? ["off", "warn"].includes(value.text)
      : ts.isNumericLiteral(value) &&
        (value.text === "0" || (inRules && value.text === "1"));
    if (!disabled) return;
    ranges.push({
      start: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      end: file.getLineAndCharacterOfPosition(node.end).line + 1,
    });
  });
  const commentLines = new Set();
  for (const comment of iterateComments(file)) {
    const start = file.getLineAndCharacterOfPosition(comment.pos).line + 1;
    const end = file.getLineAndCharacterOfPosition(comment.end).line + 1;
    for (let line = start; line <= end; line++) commentLines.add(line);
  }
  return { ranges, commentLines };
}

/**
 * String and plain template literals longer than `min` characters, with their 1-based lines.
 *
 * @param {string} source @param {string} path @param {number} min
 */
export function longStringLiterals(source, path, min) {
  const ts = typescript();
  const file = parse(source, path);
  /** @type {{ text: string; line: number }[]} */
  const literals = [];
  walk(file, (node) => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      node.text.length > min &&
      !ts.isImportDeclaration(node.parent) &&
      !ts.isExportDeclaration(node.parent)
    ) {
      literals.push({
        text: node.text,
        line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      });
    }
  });
  return literals;
}

/**
 * 1-based lines of explicit `any` type nodes (`SyntaxKind.AnyKeyword`) and all comment lines in a TS file.
 *
 * @param {string} source @param {string} path
 */
export function explicitAnyLocations(source, path) {
  const ts = typescript();
  const file = parse(source, path);
  const lines = new Set();
  walk(file, (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      lines.add(
        file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      );
    }
  });
  /** @type {Map<number, string[]>} */
  const commentsByLine = new Map();
  for (const comment of iterateComments(file)) {
    const start = file.getLineAndCharacterOfPosition(comment.pos).line + 1;
    const end = file.getLineAndCharacterOfPosition(comment.end).line + 1;
    for (let line = start; line <= end; line++) {
      commentsByLine.set(line, [
        ...(commentsByLine.get(line) ?? []),
        comment.text,
      ]);
    }
  }
  return { anyLines: [...lines], commentsByLine };
}

const timerModules = new Set([
  "node:timers",
  "timers",
  "node:timers/promises",
  "timers/promises",
]);
const timerHostObjects = new Set([
  "globalThis",
  "window",
  "self",
  "timers",
  "timersPromises",
]);
const sleepHostObjects = new Set([
  "timers",
  "timersPromises",
  "helpers",
  "utils",
]);

/**
 * 1-based lines of real-time waits (`setTimeout` / `sleep`) in a component test file.
 *
 * @param {string} source
 * @param {string} path
 * @returns {number[]}
 */
export function realtimeWaitLines(source, path) {
  const ts = typescript();
  if (!/\b(?:setTimeout|sleep)\b|timers(?:\/promises)?/.test(source)) return [];
  const file = parse(source, path);
  /** @type {Set<string>} */
  const timerAliases = new Set();
  /** @type {Set<string>} */
  const hostAliases = new Set(timerHostObjects);
  for (const stmt of file.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier) ||
      !timerModules.has(stmt.moduleSpecifier.text)
    )
      continue;
    if (stmt.importClause?.name) hostAliases.add(stmt.importClause.name.text);
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      hostAliases.add(bindings.name.text);
    } else if (bindings && ts.isNamedImports(bindings)) {
      for (const spec of bindings.elements) {
        const imported = (spec.propertyName ?? spec.name).text;
        if (imported === "setTimeout") timerAliases.add(spec.name.text);
      }
    }
  }
  /** @type {Set<number>} */
  const lines = new Set();
  walk(file, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    let hit = false;
    if (ts.isIdentifier(callee)) {
      hit =
        callee.text === "setTimeout" ||
        callee.text === "sleep" ||
        timerAliases.has(callee.text);
    } else if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression)
    ) {
      hit =
        (callee.name.text === "setTimeout" &&
          hostAliases.has(callee.expression.text)) ||
        (callee.name.text === "sleep" &&
          sleepHostObjects.has(callee.expression.text));
    }
    if (hit) {
      lines.add(
        file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      );
    }
  });
  return [...lines].sort((a, b) => a - b);
}

const cCommentExt = /\.(?:[cm]?[jt]sx?|tf|tfvars|hcl|tftpl)$/i;
const hashCommentExt =
  /\.(?:ya?ml|sh|bash|zsh|py|toml|tf|tfvars|hcl|tftpl|service)$/i;
const sqlCommentExt = /\.sql$/i;
const envFilePattern = /(?:^|\/)\.env(?:\.[^/]+)?$|Dockerfile/i;

/**
 * Strip line and multi-line comments outside string literals so active code/values
 * after inline block comments are checked and trailing comments never false-positive.
 *
 * @param {string} source
 * @param {string} path
 * @returns {string[]}
 */
export function stripCommentsByLine(source, path) {
  const cComments = cCommentExt.test(path);
  const hashComments = hashCommentExt.test(path) || envFilePattern.test(path);
  const sqlComments = sqlCommentExt.test(path);
  const lines = source.replace(/\r\n|\r/g, "\n").split("\n");
  /** @type {string[]} */
  const result = [];
  let inBlock = false;
  for (const line of lines) {
    let out = "";
    /** @type {string | null} */
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i] ?? "";
      const next = line[i + 1] ?? "";
      if (inBlock) {
        if (ch === "*" && next === "/") {
          inBlock = false;
          i += 1;
        }
        continue;
      }
      if (quote !== null) {
        out += ch;
        if (ch === "\\" && i + 1 < line.length) {
          out += next;
          i += 1;
        } else if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (
        ch === '"' ||
        ch === "'" ||
        ((cComments || !sqlComments) && !hashComments && ch === "`")
      ) {
        quote = ch;
        out += ch;
        continue;
      }
      if ((cComments || sqlComments) && ch === "/" && next === "*") {
        inBlock = true;
        i += 1;
        continue;
      }
      if (cComments && ch === "/" && next === "/") break;
      if (sqlComments && ch === "-" && next === "-") break;
      if (
        hashComments &&
        ch === "#" &&
        (i === 0 || /\s/.test(line[i - 1] ?? ""))
      ) {
        break;
      }
      out += ch;
    }
    result.push(out);
  }
  return result;
}
