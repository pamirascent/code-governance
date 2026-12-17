// AST helpers for anti-repeat guardrails: uncapped Map/Set replay stores and non-atomic config writes.
/** @import ts from "typescript" */
import { typescript } from "../hooks/typescript.js";
const handlerContextPattern =
  /(?:handler|middleware|controller|server|subscrib|subscription|webhook|listener|router)/i;
const replayNamePattern =
  /^(?:replay\w*|nonces?|idempoten\w*|dedup\w*|delivered\w*|sent)$/i;
const evictionHelperPattern =
  /\b(?:evict|prune|trim|cap|bound|lru|cleanup)(?=[A-Z_]|[^a-z]|$)/i;
const syncArrayMethods = new Set(
  "map forEach filter flatMap reduce reduceRight some every find findIndex sort".split(
    " ",
  ),
);
/** @param {ts.Node} node */
export function isFunctionLike(node) {
  const ts = typescript();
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
  const ts = typescript();
  let current = expr;
  while (current) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current)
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
  const ts = typescript();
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
  const ts = typescript();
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
  const ts = typescript();
  if (
    (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) &&
    fn.name &&
    ts.isIdentifier(fn.name)
  ) {
    return fn.name.text;
  }
  return ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
    ? fn.parent.name.text
    : "";
}
/** @param {ts.Node} fn @param {ts.Node} outerFn */
function isAsyncOrReturnedNestedFn(fn, outerFn) {
  const ts = typescript();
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
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (cur === maybeAncestor) return true;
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
  const ts = typescript();
  const K = ts.SyntaxKind;
  const comparisonOps = new Set([
    K.LessThanToken,
    K.LessThanEqualsToken,
    K.GreaterThanToken,
    K.GreaterThanEqualsToken,
    K.EqualsEqualsToken,
    K.EqualsEqualsEqualsToken,
    K.ExclamationEqualsToken,
    K.ExclamationEqualsEqualsToken,
  ]);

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
   *   mutationCalls: ts.CallExpression[];
   *   guardedCalls: Set<ts.CallExpression>;
   * }} Candidate
   */
  /** @type {Candidate[]} */
  const candidates = [];
  /** @type {ts.Node[]} */
  const fnStack = [];
  /** @type {ts.ClassLikeDeclaration[]} */
  const classStack = [];
  /** @param {Pick<Candidate, "kind" | "scopeNode" | "declaringFn" | "name" | "isPersistent" | "isHandlerNamed">} info @param {ts.Node} declNode */
  function pushCandidate(info, declNode) {
    if (
      info.kind === "prop" &&
      candidates.some(
        (c) =>
          c.kind === "prop" &&
          c.scopeNode === info.scopeNode &&
          c.name === info.name,
      )
    ) {
      return;
    }
    candidates.push({
      ...info,
      line:
        file.getLineAndCharacterOfPosition(declNode.getStart(file)).line + 1,
      mutated: false,
      mutatedInNestedFn: false,
      hasEviction: false,
      mutationCalls: [],
      guardedCalls: new Set(),
    });
  }
  /** @param {ts.Node} node */
  function collectCandidates(node) {
    const pushedFn = isFunctionLike(node);
    const pushedClass = ts.isClassLike(node);
    if (pushedFn) fnStack.push(node);
    if (pushedClass) classStack.push(node);
    const classNode = classStack.at(-1);
    const addProp = (/** @type {string} */ name) => {
      if (classNode) {
        pushCandidate(
          {
            kind: "prop",
            scopeNode: classNode,
            declaringFn: undefined,
            name,
            isPersistent: true,
            isHandlerNamed: true,
          },
          node,
        );
      }
    };
    if (
      ts.isPropertyDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isMapOrSetNew(node.initializer)
    ) {
      addProp(node.name.text);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === K.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.expression.kind === K.ThisKeyword &&
      isMapOrSetNew(node.right)
    ) {
      addProp(node.left.name.text);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isMapOrSetNew(node.initializer)
    ) {
      const declaringFn = fnStack.at(-1);
      const isPersistent = declaringFn === undefined;
      const fnName = declaringFn ? functionNameText(declaringFn) : "";
      pushCandidate(
        {
          kind: "var",
          scopeNode: isPersistent ? file : enclosingBlockScope(node),
          declaringFn,
          name: node.name.text,
          isPersistent,
          isHandlerNamed:
            replayNamePattern.test(node.name.text) ||
            handlerContextPattern.test(fnName) ||
            handlerContextPattern.test(path),
        },
        node,
      );
    }
    ts.forEachChild(node, collectCandidates);
    if (pushedClass) classStack.pop();
    if (pushedFn) fnStack.pop();
  }
  collectCandidates(file);
  if (candidates.length === 0) return [];
  /** @param {ts.Node} node @param {"var" | "prop"} kind @param {string} name */
  function findCandidate(node, kind, name) {
    /** @type {Candidate | undefined} */
    let best;
    for (const c of candidates) {
      if (c.kind !== kind || c.name !== name) continue;
      if (c.scopeNode !== file && !isDescendant(node, c.scopeNode)) continue;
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
      candidate = findCandidate(node, "prop", node.name.text);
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
        candidate = findCandidate(node, "var", node.text);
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
          candidate.mutationCalls.push(gp);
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
          applySizeGuard(gp, parent, candidate);
        }
      }
    }

    ts.forEachChild(node, visitUsages);
    if (pushedFn) fnStack.pop();
  }

  /** @param {ts.Node} root @param {(n: ts.Node) => void} fn */
  function walkSameFn(root, fn) {
    /** @param {ts.Node} n */
    const walk = (n) => {
      if (n !== root && isFunctionLike(n)) return;
      fn(n);
      ts.forEachChild(n, walk);
    };
    walk(root);
  }

  /** @param {ts.Expression | undefined} expr @param {Candidate} cand */
  function referencesCandidate(expr, cand) {
    const inner = unwrapExpr(expr);
    if (!inner) return false;
    return cand.kind === "prop"
      ? ts.isPropertyAccessExpression(inner) &&
          inner.expression.kind === K.ThisKeyword &&
          inner.name.text === cand.name
      : ts.isIdentifier(inner) && inner.text === cand.name;
  }

  /** @param {ts.CallExpression} call @param {Candidate} cand @param {string} methods */
  function isCandidateCall(call, cand, methods) {
    return (
      ts.isPropertyAccessExpression(call.expression) &&
      methods.includes(call.expression.name.text) &&
      referencesCandidate(call.expression.expression, cand)
    );
  }

  /** @param {ts.Node} stmt @param {Candidate} cand */
  function branchRejectsOrEvicts(stmt, cand) {
    let firstMutPos = Infinity;
    walkSameFn(stmt, (n) => {
      if (ts.isCallExpression(n) && isCandidateCall(n, cand, "set add")) {
        firstMutPos = Math.min(firstMutPos, n.getStart(file));
      }
    });
    for (const s of ts.isBlock(stmt) ? stmt.statements : [stmt]) {
      if (s.getStart(file) >= firstMutPos) break;
      if (
        ts.isReturnStatement(s) ||
        ts.isThrowStatement(s) ||
        ts.isContinueStatement(s) ||
        ts.isBreakStatement(s)
      ) {
        return true;
      }
    }
    let foundEviction = false;
    walkSameFn(stmt, (n) => {
      if (
        foundEviction ||
        n.getStart(file) >= firstMutPos ||
        !ts.isCallExpression(n)
      ) {
        return;
      }
      if (
        isCandidateCall(n, cand, "delete clear") ||
        (evictionHelperPattern.test(n.expression.getText(file)) &&
          n.arguments.some((arg) => referencesCandidate(arg, cand)))
      ) {
        foundEviction = true;
      }
    });
    return foundEviction;
  }

  /** @param {ts.Node} branch @param {Candidate} candidate */
  function markGuardedMutations(branch, candidate) {
    walkSameFn(branch, (n) => {
      if (ts.isCallExpression(n) && isCandidateCall(n, candidate, "set add")) {
        candidate.guardedCalls.add(n);
      }
    });
  }

  /** @param {ts.BinaryExpression} bin @param {ts.PropertyAccessExpression} sizeAccess @param {Candidate} candidate */
  function applySizeGuard(bin, sizeAccess, candidate) {
    /** @type {ts.Node} */
    let current = bin;
    let negated = false;
    const k = bin.operatorToken.kind;
    const upperBound =
      bin.left === sizeAccess || isDescendant(sizeAccess, bin.left)
        ? k === K.LessThanToken || k === K.LessThanEqualsToken
        : k === K.GreaterThanToken || k === K.GreaterThanEqualsToken;
    const isRoom = () => negated !== upperBound;
    while (current.parent) {
      const p = current.parent;
      const isBoolBin =
        ts.isBinaryExpression(p) &&
        (p.operatorToken.kind === K.AmpersandAmpersandToken ||
          p.operatorToken.kind === K.BarBarToken);
      if (
        ts.isParenthesizedExpression(p) ||
        ts.isPrefixUnaryExpression(p) ||
        isBoolBin
      ) {
        if (
          ts.isPrefixUnaryExpression(p) &&
          p.operator === K.ExclamationToken
        ) {
          negated = !negated;
        }
        if (
          isBoolBin &&
          p.operatorToken.kind === K.AmpersandAmpersandToken &&
          p.left === current &&
          isRoom()
        ) {
          markGuardedMutations(p.right, candidate);
        }
        current = p;
        continue;
      }
      if (ts.isIfStatement(p) && p.expression === current) {
        if (!isRoom()) {
          if (branchRejectsOrEvicts(p.thenStatement, candidate))
            candidate.hasEviction = true;
          else if (p.elseStatement)
            markGuardedMutations(p.elseStatement, candidate);
        } else {
          markGuardedMutations(p.thenStatement, candidate);
          if (
            p.elseStatement &&
            branchRejectsOrEvicts(p.elseStatement, candidate)
          ) {
            candidate.hasEviction = true;
          }
        }
      } else if (ts.isWhileStatement(p) && p.expression === current) {
        if (branchRejectsOrEvicts(p.statement, candidate))
          candidate.hasEviction = true;
      } else if (ts.isConditionalExpression(p) && p.condition === current) {
        markGuardedMutations(isRoom() ? p.whenTrue : p.whenFalse, candidate);
      }
      break;
    }
  }
  visitUsages(file);

  return candidates
    .filter((c) => {
      if (!c.mutated) return false;
      const bounded =
        c.hasEviction ||
        (c.mutationCalls.length > 0 &&
          c.mutationCalls.every((m) => c.guardedCalls.has(m)));
      return (
        !bounded &&
        (c.isPersistent || (c.mutatedInNestedFn && c.isHandlerNamed))
      );
    })
    .map((c) => c.line);
}
