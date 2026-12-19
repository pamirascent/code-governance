/** @import ts from "typescript" */
import { parseTree } from "jsonc-parser";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import { typescript } from "../hooks/typescript.js";
import { isInTypeContext } from "./ar074-ar084-syntax.js";
import { parse } from "./syntax.js";

/** @param {ts.Node} node */
function isCampaignGoalRef(node) {
  const ts = typescript();
  return (
    (ts.isIdentifier(node) && node.text === "campaignGoal") ||
    (ts.isPropertyAccessExpression(node) && node.name.text === "campaignGoal")
  );
}

/** @param {ts.Node} node */
function stringText(node) {
  const ts = typescript();
  return ts.isStringLiteralLike(node) ? node.text : undefined;
}

/** @param {ts.ObjectLiteralExpression} obj */
function objectGoal(obj) {
  const ts = typescript();
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = ts.isIdentifier(prop.name)
      ? prop.name.text
      : ts.isStringLiteralLike(prop.name)
        ? prop.name.text
        : "";
    if (key === "campaignGoal") return stringText(prop.initializer);
  }
  return undefined;
}

/** @param {ts.JsxOpeningLikeElement} el */
function jsxGoal(el) {
  const ts = typescript();
  for (const attr of el.attributes.properties) {
    if (!ts.isJsxAttribute(attr) || attr.name.getText() !== "campaignGoal")
      continue;
    if (!attr.initializer) continue;
    if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression)
      return stringText(attr.initializer.expression);
  }
  return undefined;
}

/**
 * Evaluate whether an expression tests `campaignGoal === "app_downloads"` (`"eq"`),
 * `!== "app_downloads"` (`"neq"`), or `=== <other>` (`"other_eq"`).
 *
 * @param {ts.Expression} expr
 * @returns {"eq" | "neq" | "other_eq" | undefined}
 */
function campaignGoalCondition(expr) {
  const ts = typescript();
  let cur = expr;
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
  if (!ts.isBinaryExpression(cur)) return undefined;
  const op = cur.operatorToken.kind;
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
    return campaignGoalCondition(cur.left) ?? campaignGoalCondition(cur.right);
  }
  const isEq =
    op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    op === ts.SyntaxKind.EqualsEqualsToken;
  const isNeq =
    op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    op === ts.SyntaxKind.ExclamationEqualsToken;
  if (!isEq && !isNeq) return undefined;
  const val = isCampaignGoalRef(cur.left)
    ? stringText(cur.right)
    : isCampaignGoalRef(cur.right)
      ? stringText(cur.left)
      : undefined;
  if (val === undefined) return undefined;
  if (isEq) return val === "app_downloads" ? "eq" : "other_eq";
  return val === "app_downloads" ? "neq" : undefined;
}

/**
 * Find anti-download copy inside JS/TS/JSX when `campaignGoal === "app_downloads"` is active.
 *
 * @param {string} source
 * @param {string} path
 * @param {RegExp} pattern
 * @returns {{ line: number; text: string }[]}
 */
export function antiDownloadInTs(source, path, pattern) {
  const ts = typescript();
  const file = parse(source, path);
  const lines = source.split("\n");
  /** @type {{ line: number; text: string }[]} */
  const hits = [];
  const seen = new Set();

  /** @param {ts.Node} node @param {boolean} active */
  function visitNode(node, active) {
    if (ts.isObjectLiteralExpression(node)) {
      const g = objectGoal(node);
      const next = g === undefined ? active : g === "app_downloads";
      ts.forEachChild(node, (child) => visitNode(child, next));
      return;
    }
    if (ts.isJsxElement(node)) {
      const g = jsxGoal(node.openingElement);
      const next = g === undefined ? active : g === "app_downloads";
      visitNode(node.openingElement, next);
      for (const child of node.children) visitNode(child, next);
      return;
    }
    if (ts.isJsxSelfClosingElement(node)) {
      const g = jsxGoal(node);
      const next = g === undefined ? active : g === "app_downloads";
      ts.forEachChild(node, (child) => visitNode(child, next));
      return;
    }
    if (ts.isIfStatement(node)) {
      const cond = campaignGoalCondition(node.expression);
      const thenActive = cond === "eq" ? true : cond ? false : active;
      const elseActive = cond === "eq" ? false : cond === "neq" ? true : active;
      visitNode(node.thenStatement, thenActive);
      if (node.elseStatement) visitNode(node.elseStatement, elseActive);
      return;
    }
    if (ts.isConditionalExpression(node)) {
      const cond = campaignGoalCondition(node.condition);
      const trueActive = cond === "eq" ? true : cond ? false : active;
      const falseActive =
        cond === "eq" ? false : cond === "neq" ? true : active;
      visitNode(node.whenTrue, trueActive);
      visitNode(node.whenFalse, falseActive);
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      const cond = campaignGoalCondition(node.left);
      visitNode(node.left, active);
      visitNode(node.right, cond === "eq" ? true : cond ? false : active);
      return;
    }
    if (ts.isSwitchStatement(node) && isCampaignGoalRef(node.expression)) {
      for (const clause of node.caseBlock.clauses) {
        const next = ts.isCaseClause(clause)
          ? stringText(clause.expression) === "app_downloads"
          : false;
        for (const stmt of clause.statements) visitNode(stmt, next);
      }
      return;
    }
    if (ts.isBlock(node) || ts.isSourceFile(node)) {
      let blockActive = active;
      for (const stmt of node.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (
              ts.isIdentifier(decl.name) &&
              decl.name.text === "campaignGoal" &&
              decl.initializer
            ) {
              const v = stringText(decl.initializer);
              if (v !== undefined) blockActive = v === "app_downloads";
            }
          }
        } else if (
          ts.isExpressionStatement(stmt) &&
          ts.isBinaryExpression(stmt.expression) &&
          stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          isCampaignGoalRef(stmt.expression.left)
        ) {
          const v = stringText(stmt.expression.right);
          if (v !== undefined) blockActive = v === "app_downloads";
        }
        visitNode(stmt, blockActive);
      }
      return;
    }
    if (
      active &&
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateLiteralToken(node) ||
        ts.isJsxText(node)) &&
      !ts.isImportDeclaration(node.parent) &&
      !ts.isExportDeclaration(node.parent) &&
      !isInTypeContext(node) &&
      pattern.test(node.text)
    ) {
      const start = node.getStart(file);
      if (!seen.has(start)) {
        seen.add(start);
        const line = file.getLineAndCharacterOfPosition(start).line + 1;
        hits.push({ line, text: (lines[line - 1] ?? "").trim() });
      }
    }
    ts.forEachChild(node, (child) => visitNode(child, active));
  }

  visitNode(file, false);
  return hits;
}

/**
 * Find anti-download copy inside JSON or YAML manifests where `campaignGoal === "app_downloads"`.
 *
 * @param {string} source
 * @param {string} path
 * @param {RegExp} pattern
 * @returns {{ line: number; text: string }[]}
 */
export function antiDownloadInData(source, path, pattern) {
  const lines = source.split("\n");
  /** @type {{ line: number; text: string }[]} */
  const hits = [];
  if (path.endsWith(".json")) {
    const root = parseTree(source, [], { allowTrailingComma: true });
    if (!root) return hits;
    /** @param {import("jsonc-parser").Node} node @param {string | undefined} goal */
    const walkJson = (node, goal) => {
      if (node.type === "object" && node.children) {
        let next = goal;
        for (const prop of node.children) {
          const k = prop.children?.[0]?.value;
          const v = prop.children?.[1];
          if (k === "campaignGoal" && v?.type === "string")
            next = String(v.value);
        }
        for (const prop of node.children) {
          const v = prop.children?.[1];
          if (v) walkJson(v, next);
        }
      } else if (node.type === "array" && node.children) {
        for (const child of node.children) walkJson(child, goal);
      } else if (
        node.type === "string" &&
        goal === "app_downloads" &&
        pattern.test(String(node.value))
      ) {
        const line = source.slice(0, node.offset).split("\n").length;
        hits.push({ line, text: (lines[line - 1] ?? "").trim() });
      }
    };
    walkJson(root, undefined);
    return hits;
  }
  const lc = new LineCounter();
  const doc = parseDocument(source, { lineCounter: lc });
  /** @param {unknown} node @param {string | undefined} goal */
  const walkYaml = (node, goal) => {
    if (isMap(node)) {
      let next = goal;
      for (const item of node.items) {
        if (
          isScalar(item.key) &&
          item.key.value === "campaignGoal" &&
          isScalar(item.value)
        )
          next = String(item.value.value);
      }
      for (const item of node.items) walkYaml(item.value, next);
    } else if (isSeq(node)) {
      for (const item of node.items) walkYaml(item, goal);
    } else if (
      isScalar(node) &&
      typeof node.value === "string" &&
      goal === "app_downloads" &&
      pattern.test(node.value) &&
      node.range
    ) {
      const start = lc.linePos(node.range[0]).line;
      const isBlock =
        node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED";
      const line = isBlock ? start + 1 : start;
      hits.push({ line, text: (lines[line - 1] ?? "").trim() });
    }
  };
  walkYaml(doc.contents, undefined);
  return hits;
}
