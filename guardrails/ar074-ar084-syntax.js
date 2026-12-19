/** @import ts from "typescript" */
import { builtinModules } from "node:module";
import { typescript } from "../hooks/typescript.js";
import { alwaysExcluded, matches, skillCopies, testGlobs } from "./shared.js";
import { lineLocator, parse, walk } from "./syntax.js";

const builtins = new Set(builtinModules);

export const jsExt = /\.[cm]?[jt]sx?$/i;
export const docOrConfigDir =
  /^(?:skills|templates|presets|rules|\.devcontainer)(?:\/|$)/;
const nonRuntimePath =
  /(?:^|\/)(?:fixtures|__fixtures__|testdata|docs|changelog[^/]*|tests?|__tests__|e2e)(?:\/|$)|\.(?:test|spec|e2e|stories|story|fixture|tftest|d)\./i;
const pythonTestGlobs = [
  "**/test_*.py",
  "**/*_test.py",
  "**/{test,tests,task-system-tests}/**/*.py",
];

/** @param {string} path */
export function isExcludedRuntime(path) {
  return (
    matches(path, alwaysExcluded) ||
    matches(path, skillCopies) ||
    matches(path, testGlobs) ||
    matches(path, pythonTestGlobs) ||
    nonRuntimePath.test(path)
  );
}

/** @param {ts.Node} node @param {ts.SourceFile} [file] */
export function templateStaticText(node, file) {
  const ts = typescript();
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans
        .map((span) => {
          const exprText = file
            ? span.expression.getText(file).replace(/[^\n]/g, " ")
            : "";
          return `\${${exprText}}${span.literal.text}`;
        })
        .join("")
    );
  }
  return undefined;
}

/**
 * Visit JS/TS string and template literals outside imports, exports, and type positions.
 *
 * @param {string} source
 * @param {string} path
 * @param {(text: string, node: ts.Node, line: number) => void} onText
 */
export function visitRuntimeStrings(source, path, onText) {
  const ts = typescript();
  const file = parse(source, path);
  const locate = lineLocator(source);
  walk(file, (node) => {
    const parent = node.parent;
    if (
      !parent ||
      ts.isImportDeclaration(parent) ||
      ts.isExportDeclaration(parent) ||
      isInTypeContext(node)
    )
      return;
    const text = templateStaticText(node, file);
    if (text === undefined) return;
    if (ts.isTemplateLiteralToken(node) && ts.isTemplateExpression(parent))
      return;
    onText(text, node, locate(node.getStart(file)));
  });
}

/**
 * Extract quoted string literals from Python source outside `#` comments.
 *
 * @param {string} source
 * @returns {{ text: string; line: number }[]}
 */
export function pythonStringLiterals(source) {
  /** @type {{ text: string; line: number }[]} */
  const hits = [];
  const text = source.replace(/\r\n|\r/g, "\n");
  let line = 1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (ch === "\n") {
      line += 1;
      continue;
    }
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") i += 1;
      if (text[i] === "\n") line += 1;
      continue;
    }
    if (ch !== "'" && ch !== '"') continue;
    const triple = text.slice(i, i + 3) === ch.repeat(3);
    const delim = triple ? ch.repeat(3) : ch;
    const startLine = line;
    i += delim.length;
    let body = "";
    while (i < text.length) {
      if (triple) {
        if (text.slice(i, i + 3) === delim) {
          i += 2;
          break;
        }
        const cur = text[i] ?? "";
        if (cur === "\n") line += 1;
        body += cur;
      } else {
        const cur = text[i] ?? "";
        if (cur === "\n") break;
        if (cur === "\\" && i + 1 < text.length) {
          const next = text[i + 1] ?? "";
          if (next === "\n") line += 1;
          else body += cur + next;
          i += 1;
        } else if (cur === ch) {
          break;
        } else {
          body += cur;
        }
      }
      i += 1;
    }
    hits.push({ text: body, line: startLine });
  }
  return hits;
}

/** @param {string} spec */
function packageNameFromSpecifier(spec) {
  if (
    !spec ||
    spec.startsWith(".") ||
    spec.startsWith("/") ||
    spec.startsWith("#") ||
    /^[a-z][a-z0-9+.-]*:/i.test(spec)
  )
    return undefined;
  const parts = spec.split("/");
  const name = spec.startsWith("@")
    ? parts.length >= 2 && parts[0] && parts[1]
      ? `${parts[0]}/${parts[1]}`
      : undefined
    : parts[0] || undefined;
  return name && !builtins.has(name) ? name : undefined;
}

/** @param {ts.Node} node */
export function isInTypeContext(node) {
  const ts = typescript();
  return Boolean(ts.findAncestor(node, ts.isTypeNode));
}

/** @param {ts.Node} expr */
function isRequireCall(expr) {
  const ts = typescript();
  if (ts.isIdentifier(expr)) return expr.text === "require";
  if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "require" &&
    expr.name.text === "resolve"
  )
    return true;
  if (ts.isCallExpression(expr)) {
    const inner = expr.expression;
    return (
      (ts.isIdentifier(inner) && inner.text === "createRequire") ||
      (ts.isPropertyAccessExpression(inner) &&
        inner.name.text === "createRequire")
    );
  }
  return false;
}

/**
 * Extract runtime package imports and requires from a JS/TS file, skipping type-only declarations.
 *
 * @param {string} source
 * @param {string} path
 * @returns {{ pkg: string; line: number; text: string }[]}
 */
export function tsRuntimePackageImports(source, path) {
  const ts = typescript();
  const file = parse(source, path);
  const lines = source.split("\n");
  /** @type {{ pkg: string; line: number; text: string }[]} */
  const imports = [];
  /** @param {string} spec @param {ts.Node} node */
  const push = (spec, node) => {
    const pkg = packageNameFromSpecifier(spec);
    if (!pkg) return;
    const line =
      file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    imports.push({ pkg, line, text: (lines[line - 1] ?? "").trim() });
  };
  walk(file, (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) return;
      if (
        clause &&
        !clause.name &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly)
      )
        return;
      push(node.moduleSpecifier.text, node);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (node.isTypeOnly) return;
      if (
        node.exportClause &&
        ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((el) => el.isTypeOnly)
      )
        return;
      push(node.moduleSpecifier.text, node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      push(node.moduleReference.expression.text, node);
    } else if (
      ts.isCallExpression(node) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      !isInTypeContext(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        isRequireCall(node.expression))
    ) {
      push(node.arguments[0].text, node);
    }
  });
  return imports;
}
