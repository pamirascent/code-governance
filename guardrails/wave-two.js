// Narrow syntax checks. Never execute scanned modules or echo request data.
/** @import ts from "typescript" */
import { typescript } from "../hooks/typescript.js";
import { isFunctionLike, unwrapExpr } from "./anti-repeat-syntax.js";
import { matches, sourceGlob, skillCopies, testGlobs } from "./shared.js";
import { parse, walk } from "./syntax.js";

/** @param {ts.Node} node */
function owner(node) {
  const ts = typescript();
  const fn = ts.findAncestor(node, isFunctionLike);
  if (!fn || !isFunctionLike(fn)) return "";
  const binding = fn.parent;
  return (
    fn.name?.getText() ??
    (ts.isVariableDeclaration(binding) || ts.isPropertyAssignment(binding)
      ? binding.name.getText()
      : "")
  );
}

/** @param {ts.CallExpression} call */
function clientFailure(call) {
  const ts = typescript();
  const target = call.expression.getText();
  const value = call.arguments[0]?.getText();
  const status =
    /^(?:res|response|reply|ctx)\.(?:status|sendStatus|code)$/.test(target) &&
    (value === "400" || value === "403");
  const web =
    /^(?:Response|NextResponse)\.json$/.test(target) && call.arguments[1];
  if (
    !status &&
    !(
      web &&
      ts.isObjectLiteralExpression(web) &&
      web.properties.some(
        (p) =>
          ts.isPropertyAssignment(p) &&
          p.name.getText() === "status" &&
          /^(400|403)$/.test(p.initializer.getText()),
      )
    )
  )
    return false;
  const stmt = ts.findAncestor(
    call,
    (n) =>
      ts.isStatement(n) || isFunctionLike(n) || ts.isConditionalExpression(n),
  );
  if (!stmt || !(ts.isReturnStatement(stmt) || ts.isExpressionStatement(stmt)))
    return false;
  const block = stmt.parent;
  if (
    !ts.isBlock(block) ||
    !ts.isCatchClause(block.parent) ||
    block.statements.at(-1) !== stmt
  )
    return false;
  // Request decoding and validation also return rejected promises. Require
  // an operational call in this try body, ignoring strings and nested callbacks.
  /** @param {ts.Node} node @returns {boolean} */
  function operational(node) {
    if (isFunctionLike(node)) return false;
    if (
      ts.isCallExpression(node) &&
      /(?:^|\.)(?:db|store|storage|provider|repository|sqlite|client|service|upstream|fetch|load|save|persist|send|query|read|write)(?:[A-Z]|\.|$)/.test(
        node.expression.getText(),
      )
    )
      return true;
    return ts.forEachChild(node, operational) ?? false;
  }
  return operational(block.parent.parent.tryBlock);
}

/** @param {ts.CallExpression} call */
function digest(call) {
  const ts = typescript();
  const name = owner(call);
  if (
    !/(tenant|actor|scope|idempotency)/i.test(name) ||
    !/(digest|hash|key|fingerprint)/i.test(name)
  )
    return false;
  const context = ts.findAncestor(
    call.parent,
    (n) =>
      ts.isCallExpression(n) || ts.isReturnStatement(n) || isFunctionLike(n),
  );
  return (
    context &&
    (ts.isCallExpression(context)
      ? /(?:hash|update|digest|sha256)$/i.test(context.expression.getText())
      : ts.isReturnStatement(context) || ts.isArrowFunction(context))
  );
}

/** @param {ts.CallExpression} call */
function immediateRevoke(call) {
  const ts = typescript();
  const stmt = call.parent;
  const url = call.arguments[0];
  if (!url || !ts.isIdentifier(url) || !ts.isExpressionStatement(stmt))
    return false;
  const block = stmt.parent;
  if (!ts.isBlock(block) && !ts.isSourceFile(block)) return false;
  let index = block.statements.indexOf(stmt);
  const cleanup = block.statements[index - 1];
  if (
    cleanup &&
    ts.isExpressionStatement(cleanup) &&
    ts.isCallExpression(cleanup.expression) &&
    ts.isPropertyAccessExpression(cleanup.expression.expression) &&
    cleanup.expression.expression.name.text === "remove"
  )
    index--;
  const prev = block.statements[index - 1];
  if (
    !prev ||
    !ts.isExpressionStatement(prev) ||
    !ts.isCallExpression(prev.expression)
  )
    return false;
  const click = prev.expression.expression;
  if (!ts.isPropertyAccessExpression(click) || click.name.text !== "click")
    return false;
  const anchor = click.expression.getText();
  for (let i = index - 2; i >= 0; i--) {
    const before = block.statements[i];
    if (!before || !ts.isExpressionStatement(before)) break;
    const e = before.expression;
    if (
      !ts.isBinaryExpression(e) ||
      e.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    )
      break;
    if (e.left.getText() === anchor + ".href")
      return e.right.getText() === url.text;
  }
  return false;
}

/** @param {ts.CallExpression} call */
function missingCatch(call) {
  const ts = typescript();
  const method = call.expression;
  if (
    call.arguments.length !== 2 ||
    !ts.isPropertyAccessExpression(method) ||
    method.name.text !== "then"
  )
    return false;
  const base = unwrapExpr(method.expression);
  const dynamic =
    base &&
    ts.isCallExpression(base) &&
    base.expression.kind === ts.SyntaxKind.ImportKeyword;
  if (
    !dynamic &&
    !/^(?:mount|render)(?:App|Root)?$/.test(call.arguments[0]?.getText() ?? "")
  )
    return false;
  /** @type {ts.Node} */
  let current = call;
  while (current.parent) {
    const parent = current.parent;
    if (ts.isParenthesizedExpression(parent)) {
      current = parent;
      continue;
    }
    if (
      !ts.isPropertyAccessExpression(parent) ||
      parent.expression !== current ||
      !ts.isCallExpression(parent.parent)
    )
      break;
    if (parent.name.text === "catch" && parent.parent.arguments.length)
      return false;
    current = parent.parent;
  }
  return true;
}

/** @type {import("./shared.js").Rule} */
export function waveTwo(repo) {
  const ts = typescript();
  /** @type {import("./shared.js").Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !matches(path, sourceGlob) ||
      path.endsWith(".py") ||
      matches(path, [...skillCopies, ...testGlobs, "**/fixtures/**"])
    )
      continue;
    const source = repo.read(path);
    if (!/catch\b|stringify|revokeObjectURL|\bthen\b/.test(source)) continue;
    const file = parse(source, path);
    walk(file, (node) => {
      if (!ts.isCallExpression(node)) return;
      const callee = node.expression.getText();
      const hit =
        callee === "JSON.stringify" && digest(node)
          ? {
              rule: "non-canonical-digest-stringify",
              message:
                "Use RFC 8785 canonicalDigest for identity and scope keys.",
            }
          : callee === "URL.revokeObjectURL" && immediateRevoke(node)
            ? {
                rule: "sync-revoke-object-url",
                message:
                  "Defer blob URL cleanup until after the download starts.",
              }
            : missingCatch(node)
              ? {
                  rule: "then-two-arg-mount-handler",
                  message:
                    "Chain .then(mount).catch(fallback) to handle render failures.",
                }
              : clientFailure(node)
                ? {
                    rule: "catch-all-client-error-status",
                    message:
                      "Map operational failures to 500, 502 or 503. Reserve client errors for known causes.",
                  }
                : undefined;
      if (hit)
        findings.push({
          ...hit,
          path,
          line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          severity: "warning",
          text: callee,
        });
    });
  }
  return findings;
}
