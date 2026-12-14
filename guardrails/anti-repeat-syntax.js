// AST helpers for anti-repeat guardrails: uncapped Map/Set replay stores and non-atomic config writes.
import ts from "typescript";

const handlerContextPattern =
  /(?:handler|middleware|controller|server|subscrib|subscription|webhook|listener|router)/i;
const replayNamePattern =
  /^(?:replay\w*|nonces?|idempoten\w*|dedup\w*|delivered\w*|sent)$/i;
const evictionHelperPattern = /\b(?:evict|prune|trim|cap|bound|lru|cleanup)\b/i;
const syncArrayMethods = new Set([
  "map",
  "forEach",
  "filter",
  "flatMap",
  "reduce",
  "reduceRight",
  "some",
  "every",
  "find",
  "findIndex",
  "sort",
]);
const comparisonOps = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** @param {ts.Node} node */
export function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

/** @param {ts.Expression | undefined} expr @returns {ts.Expression | undefined} */
export function unwrapExpr(expr) {
  let current = expr;
  while (current) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression;
    } else {
      break;
    }
  }
  return current;
}

/** @param {ts.Expression | undefined} expr */
function isMapOrSetNew(expr) {
  const inner = unwrapExpr(expr);
  return (
    inner !== undefined &&
    ts.isNewExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    (inner.expression.text === "Map" || inner.expression.text === "Set")
  );
}

/** @param {ts.Node} node */
function enclosingBlockScope(node) {
  let current = node.parent;
  while (current) {
    if (
      ts.isBlock(current) ||
      ts.isSourceFile(current) ||
      ts.isCaseBlock(current) ||
      isFunctionLike(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return node.getSourceFile();
}

/** @param {ts.Node} fn */
function functionNameText(fn) {
  if (
    (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) &&
    fn.name &&
    ts.isIdentifier(fn.name)
  ) {
    return fn.name.text;
  }
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    return fn.parent.name.text;
  }
  return "";
}

/** @param {ts.Node} fn @param {ts.Node} outerFn */
function isAsyncOrReturnedNestedFn(fn, outerFn) {
  if (fn === outerFn || !isDescendant(fn, outerFn)) return false;
  const parent = fn.parent;
  if (
    ts.isCallExpression(parent) &&
    ts.isPropertyAccessExpression(parent.expression) &&
    syncArrayMethods.has(parent.expression.name.text) &&
    parent.arguments.includes(/** @type {ts.Expression} */ (fn))
  ) {
    return false;
  }
  return true;
}
/** @param {ts.Node} node @param {ts.Node} maybeAncestor */
function isDescendant(node, maybeAncestor) {
  let current = node.parent;
  while (current) {
    if (current === maybeAncestor) return true;
    current = current.parent;
  }
  return false;
}

/**
 * Find 1-based declaration lines of uncapped in-memory `Map`/`Set` caches or replay stores in long-lived handlers.
 *
 * @param {string} source
 * @param {string} path
 * @returns {number[]}
 */
export function unboundedMapSetLocations(source, path) {
  if (!/\bnew\s+(?:Map|Set)\b/.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  /**
   * @typedef {{
   *   kind: "var" | "prop";
   *   scopeNode: ts.Node;
   *   declaringFn: ts.Node | undefined;
   *   name: string;
   *   line: number;
   *   isPersistent: boolean;
   *   isHandlerNamed: boolean;
   *   mutated: boolean;
   *   mutatedInNestedFn: boolean;
   *   hasEviction: boolean;
   * }} Candidate
   */
  /** @type {Candidate[]} */
  const candidates = [];
  /** @type {ts.Node[]} */
  const fnStack = [];
  /** @type {ts.ClassLikeDeclaration[]} */
  const classStack = [];

  /** @param {ts.Node} node */
  function collectCandidates(node) {
    const pushedFn = isFunctionLike(node);
    const pushedClass = ts.isClassLike(node);
    if (pushedFn) fnStack.push(node);
    if (pushedClass) classStack.push(node);

    if (
      ts.isPropertyDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isMapOrSetNew(node.initializer)
    ) {
      const classNode = classStack.at(-1);
      if (classNode) {
        candidates.push({
          kind: "prop",
          scopeNode: classNode,
          declaringFn: undefined,
          name: node.name.text,
          line:
            file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          isPersistent: true,
          isHandlerNamed: true,
          mutated: false,
          mutatedInNestedFn: false,
          hasEviction: false,
        });
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
      isMapOrSetNew(node.right)
    ) {
      const classNode = classStack.at(-1);
      const propName = node.left.name.text;
      if (
        classNode &&
        !candidates.some(
          (c) =>
            c.kind === "prop" &&
            c.scopeNode === classNode &&
            c.name === propName,
        )
      ) {
        candidates.push({
          kind: "prop",
          scopeNode: classNode,
          declaringFn: undefined,
          name: propName,
          line:
            file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          isPersistent: true,
          isHandlerNamed: true,
          mutated: false,
          mutatedInNestedFn: false,
          hasEviction: false,
        });
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isMapOrSetNew(node.initializer)
    ) {
      const declaringFn = fnStack.at(-1);
      const isPersistent = declaringFn === undefined;
      const fnName = declaringFn ? functionNameText(declaringFn) : "";
      const isHandlerNamed =
        replayNamePattern.test(node.name.text) ||
        handlerContextPattern.test(fnName) ||
        handlerContextPattern.test(path);
      candidates.push({
        kind: "var",
        scopeNode: isPersistent ? file : enclosingBlockScope(node),
        declaringFn,
        name: node.name.text,
        line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
        isPersistent,
        isHandlerNamed,
        mutated: false,
        mutatedInNestedFn: false,
        hasEviction: false,
      });
    }

    ts.forEachChild(node, collectCandidates);
    if (pushedClass) classStack.pop();
    if (pushedFn) fnStack.pop();
  }
  collectCandidates(file);
  if (candidates.length === 0) return [];

  /** @param {ts.Node} node @param {string} name */
  function findVarCandidate(node, name) {
    /** @type {Candidate | undefined} */
    let best;
    for (const c of candidates) {
      if (c.kind !== "var" || c.name !== name) continue;
      if (c.scopeNode !== file && !isDescendant(node, c.scopeNode)) continue;
      if (!best || isDescendant(c.scopeNode, best.scopeNode)) best = c;
    }
    return best;
  }

  /** @param {ts.Node} node @param {string} name */
  function findPropCandidate(node, name) {
    /** @type {Candidate | undefined} */
    let best;
    for (const c of candidates) {
      if (c.kind !== "prop" || c.name !== name) continue;
      if (!isDescendant(node, c.scopeNode)) continue;
      if (!best || isDescendant(c.scopeNode, best.scopeNode)) best = c;
    }
    return best;
  }

  /** @param {ts.Node} node */
  function visitUsages(node) {
    const pushedFn = isFunctionLike(node);
    if (pushedFn) fnStack.push(node);

    /** @type {Candidate | undefined} */
    let candidate;
    /** @type {ts.Node | undefined} */
    let accessExpr;
    if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword
    ) {
      candidate = findPropCandidate(node, node.name.text);
      accessExpr = node;
    } else if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isPropertyKey =
        ts.isPropertyAccessExpression(parent) && parent.name === node;
      const isDeclName =
        (ts.isVariableDeclaration(parent) ||
          ts.isParameter(parent) ||
          ts.isPropertyDeclaration(parent)) &&
        parent.name === node;
      if (!isPropertyKey && !isDeclName) {
        candidate = findVarCandidate(node, node.text);
        accessExpr = node;
      }
    }

    if (candidate && accessExpr) {
      const parent = accessExpr.parent;
      if (
        ts.isCallExpression(parent) &&
        parent.arguments.includes(/** @type {ts.Expression} */ (accessExpr)) &&
        evictionHelperPattern.test(parent.expression.getText(file))
      ) {
        candidate.hasEviction = true;
      }
      if (
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === accessExpr
      ) {
        const prop = parent.name.text;
        const gp = parent.parent;
        if (
          (prop === "set" || prop === "add") &&
          ts.isCallExpression(gp) &&
          gp.expression === parent
        ) {
          candidate.mutated = true;
          const currentFn = fnStack.at(-1);
          if (
            candidate.declaringFn &&
            currentFn &&
            isAsyncOrReturnedNestedFn(currentFn, candidate.declaringFn)
          ) {
            candidate.mutatedInNestedFn = true;
          }
        } else if (
          (prop === "delete" || prop === "clear") &&
          ts.isCallExpression(gp) &&
          gp.expression === parent
        ) {
          candidate.hasEviction = true;
        } else if (
          prop === "size" &&
          ts.isBinaryExpression(gp) &&
          comparisonOps.has(gp.operatorToken.kind)
        ) {
          candidate.hasEviction = true;
        }
      }
    }

    ts.forEachChild(node, visitUsages);
    if (pushedFn) fnStack.pop();
  }
  visitUsages(file);

  return candidates
    .filter(
      (c) =>
        c.mutated &&
        !c.hasEviction &&
        (c.isPersistent || (c.mutatedInNestedFn && c.isHandlerNamed)),
    )
    .map((c) => c.line);
}
