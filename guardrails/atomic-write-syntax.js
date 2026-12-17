// AST helper for detecting non-atomic live-config overwrites and broken multi-file swap rollbacks.
/** @import ts from "typescript" */
import { typescript } from "../hooks/typescript.js";
import { isFunctionLike, unwrapExpr } from "./anti-repeat-syntax.js";

const liveConfigNamePattern =
  /^(?:live)?(?:config|memberships?|authority|settings|credentials)(?:Path|File)$/i;
const liveConfigLiteralPattern =
  /(?:^|\/)(?:config|memberships?|authority|settings|credentials)\.json$/i;
const stagingSegmentPattern =
  /\b(?:tmp|temp|staged|backup|work|mkdtemp|tmpdir)\b|\.tmp\b|\.next\b|\.backup\b/i;

/**
 * Find 1-based lines of non-atomic live-config overwrites or broken multi-file swap rollbacks.
 *
 * @param {string} source
 * @param {string} path
 * @returns {{ line: number; message: string }[]}
 */
export function nonAtomicConfigWriteLocations(source, path) {
  const ts = typescript();
  if (
    !/\b(?:writeFile(?:Sync)?|rename(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?)\b/.test(
      source,
    )
  ) {
    return [];
  }
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  let importsFs = false;
  /** @type {Set<string>} */
  const fsNamespaces = new Set();
  /** @type {Map<string, "write" | "rename" | "remove">} */
  const fsNamedFns = new Map();
  for (const stmt of file.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      continue;
    }
    const mod = stmt.moduleSpecifier.text;
    if (
      mod !== "node:fs" &&
      mod !== "node:fs/promises" &&
      mod !== "fs" &&
      mod !== "fs/promises"
    ) {
      continue;
    }
    importsFs = true;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name) fsNamespaces.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      fsNamespaces.add(bindings.name.text);
    } else if (bindings && ts.isNamedImports(bindings)) {
      for (const spec of bindings.elements) {
        const imported = (spec.propertyName ?? spec.name).text;
        const local = spec.name.text;
        if (imported === "writeFile" || imported === "writeFileSync") {
          fsNamedFns.set(local, "write");
        } else if (imported === "rename" || imported === "renameSync") {
          fsNamedFns.set(local, "rename");
        } else if (
          imported === "unlink" ||
          imported === "unlinkSync" ||
          imported === "rm" ||
          imported === "rmSync"
        ) {
          fsNamedFns.set(local, "remove");
        } else if (imported === "promises") {
          fsNamespaces.add(local);
        }
      }
    }
  }
  if (!importsFs) return [];

  /** @param {ts.CallExpression} call @returns {"write" | "rename" | "remove" | undefined} */
  function fsCallKind(call) {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return fsNamedFns.get(callee.text);
    if (ts.isPropertyAccessExpression(callee)) {
      const prop = callee.name.text;
      const target = callee.expression;
      const nsMatch =
        (ts.isIdentifier(target) && fsNamespaces.has(target.text)) ||
        (ts.isPropertyAccessExpression(target) &&
          ts.isIdentifier(target.expression) &&
          fsNamespaces.has(target.expression.text) &&
          target.name.text === "promises");
      if (!nsMatch) return undefined;
      if (prop === "writeFile" || prop === "writeFileSync") return "write";
      if (prop === "rename" || prop === "renameSync") return "rename";
      if (
        prop === "unlink" ||
        prop === "unlinkSync" ||
        prop === "rm" ||
        prop === "rmSync"
      ) {
        return "remove";
      }
    }
    return undefined;
  }

  /** @param {ts.Expression | undefined} expr */
  function isLiveConfigTarget(expr) {
    const inner = unwrapExpr(expr);
    if (!inner) return false;
    const text = inner.getText(file);
    if (stagingSegmentPattern.test(text)) return false;
    if (ts.isIdentifier(inner)) return liveConfigNamePattern.test(inner.text);
    if (ts.isPropertyAccessExpression(inner)) {
      return liveConfigNamePattern.test(inner.name.text);
    }
    if (
      ts.isStringLiteral(inner) ||
      ts.isNoSubstitutionTemplateLiteral(inner)
    ) {
      return liveConfigLiteralPattern.test(inner.text);
    }
    return false;
  }

  /** @param {ts.Expression | undefined} expr */
  function hasExclusiveWxFlag(expr) {
    const inner = unwrapExpr(expr);
    if (!inner || !ts.isObjectLiteralExpression(inner)) return false;
    return inner.properties.some(
      (p) =>
        ts.isPropertyAssignment(p) &&
        ts.isIdentifier(p.name) &&
        p.name.text === "flag" &&
        ts.isStringLiteral(p.initializer) &&
        /^(?:wx|ax)/.test(p.initializer.text),
    );
  }

  /** @type {{ line: number; message: string }[]} */
  const findings = [];
  /** @type {Set<number>} */
  const reportedCalls = new Set();

  /** @param {ts.Node} node */
  function inspectSwapLoops(node) {
    /** @param {ts.Expression | undefined} arg @param {string} targetText */
    const matchesSwapTarget = (arg, targetText) => {
      const inner = unwrapExpr(arg);
      return (
        inner !== undefined &&
        inner.getText(file).replace(/\s+/g, "") === targetText
      );
    };

    if (ts.isTryStatement(node)) {
      /** @param {ts.Node} sub */
      const walkTry = (sub) => {
        if (
          ts.isForOfStatement(sub) ||
          ts.isForInStatement(sub) ||
          ts.isForStatement(sub)
        ) {
          /** @type {Set<string>} */
          const targetExprs = new Set();
          if (
            (ts.isForOfStatement(sub) || ts.isForInStatement(sub)) &&
            ts.isVariableDeclarationList(sub.initializer)
          ) {
            const decl = sub.initializer.declarations[0];
            if (decl && ts.isIdentifier(decl.name)) {
              targetExprs.add(decl.name.text);
            }
          } else if (ts.isForStatement(sub)) {
            /** @type {Set<string>} */
            const indexVars = new Set();
            if (
              sub.initializer &&
              ts.isVariableDeclarationList(sub.initializer)
            ) {
              for (const decl of sub.initializer.declarations) {
                if (ts.isIdentifier(decl.name)) indexVars.add(decl.name.text);
              }
            }
            if (indexVars.size > 0) {
              /** @param {ts.Node} bodyNode */
              const collectIndexedTargets = (bodyNode) => {
                if (isFunctionLike(bodyNode)) return;
                if (
                  ts.isVariableDeclaration(bodyNode) &&
                  ts.isIdentifier(bodyNode.name) &&
                  bodyNode.initializer
                ) {
                  const init = unwrapExpr(bodyNode.initializer);
                  if (init) {
                    const nonNullInit = ts.isNonNullExpression(init)
                      ? unwrapExpr(init.expression)
                      : init;
                    if (
                      nonNullInit &&
                      ts.isElementAccessExpression(nonNullInit)
                    ) {
                      const arg = unwrapExpr(nonNullInit.argumentExpression);
                      if (
                        arg &&
                        ts.isIdentifier(arg) &&
                        indexVars.has(arg.text)
                      ) {
                        targetExprs.add(bodyNode.name.text);
                      }
                    } else if (
                      nonNullInit &&
                      ts.isCallExpression(nonNullInit) &&
                      ts.isPropertyAccessExpression(nonNullInit.expression) &&
                      nonNullInit.expression.name.text === "at"
                    ) {
                      const arg = unwrapExpr(nonNullInit.arguments[0]);
                      if (
                        arg &&
                        ts.isIdentifier(arg) &&
                        indexVars.has(arg.text)
                      ) {
                        targetExprs.add(bodyNode.name.text);
                      }
                    }
                  }
                } else if (ts.isElementAccessExpression(bodyNode)) {
                  const arg = unwrapExpr(bodyNode.argumentExpression);
                  if (arg && ts.isIdentifier(arg) && indexVars.has(arg.text)) {
                    targetExprs.add(bodyNode.getText(file).replace(/\s+/g, ""));
                  }
                }
                ts.forEachChild(bodyNode, collectIndexedTargets);
              };
              collectIndexedTargets(sub.statement);
            }
          }
          if (targetExprs.size > 0) {
            /** @type {ts.CallExpression[]} */
            const renames = [];
            /** @type {ts.CallExpression[]} */
            const records = [];
            /** @param {ts.Node} n */
            const collect = (n) => {
              if (ts.isCallExpression(n)) {
                if (fsCallKind(n) === "rename") renames.push(n);
                else if (
                  ts.isPropertyAccessExpression(n.expression) &&
                  (n.expression.name.text === "push" ||
                    n.expression.name.text === "add")
                ) {
                  records.push(n);
                }
              }
              ts.forEachChild(n, collect);
            };
            collect(sub.statement);
            for (const targetText of targetExprs) {
              const backupMove = renames.find((c) =>
                matchesSwapTarget(c.arguments[0], targetText),
              );
              const stagedMove = renames.find((c) =>
                matchesSwapTarget(c.arguments[1], targetText),
              );
              if (
                backupMove &&
                stagedMove &&
                backupMove.getStart(file) < stagedMove.getStart(file)
              ) {
                const recordCall = records.find((r) =>
                  r.arguments.some((a) => matchesSwapTarget(a, targetText)),
                );
                if (
                  !recordCall ||
                  recordCall.getStart(file) > backupMove.getStart(file)
                ) {
                  const pos = backupMove.getStart(file);
                  if (!reportedCalls.has(pos)) {
                    reportedCalls.add(pos);
                    findings.push({
                      line: file.getLineAndCharacterOfPosition(pos).line + 1,
                      message:
                        "staged multi-file swap moves the live file before recording it for rollback: record the path before moving the backup",
                    });
                  }
                }
              }
            }
          }
        }
        ts.forEachChild(sub, walkTry);
      };
      walkTry(node.tryBlock);
    }
    ts.forEachChild(node, inspectSwapLoops);
  }
  inspectSwapLoops(file);

  /** @param {ts.Node} container */
  function inspectContainer(container) {
    /** @type {ts.CallExpression[]} */
    const writes = [];
    /** @type {ts.CallExpression[]} */
    const renames = [];
    /** @type {ts.CallExpression[]} */
    const removes = [];
    /** @param {ts.Node} n */
    const collect = (n) => {
      if (n !== container && isFunctionLike(n)) {
        inspectContainer(n);
        return;
      }
      if (ts.isCallExpression(n)) {
        const kind = fsCallKind(n);
        if (kind === "write") writes.push(n);
        else if (kind === "rename") renames.push(n);
        else if (kind === "remove") removes.push(n);
      }
      ts.forEachChild(n, collect);
    };
    collect(container);

    for (const rem of removes) {
      const target = rem.arguments[0];
      if (!isLiveConfigTarget(target) || !target) continue;
      const targetText = target.getText(file);
      const replacedAfter = [...renames, ...writes].some(
        (op) =>
          op.getStart(file) > rem.getStart(file) &&
          op.arguments.some((a) => a.getText(file) === targetText),
      );
      if (replacedAfter) {
        const pos = rem.getStart(file);
        if (!reportedCalls.has(pos)) {
          reportedCalls.add(pos);
          findings.push({
            line: file.getLineAndCharacterOfPosition(pos).line + 1,
            message:
              "removes live config/membership file before replacing it: stage temp file + fsync + atomic rename with rollback instead",
          });
        }
      }
    }

    for (const wr of writes) {
      const target = wr.arguments[0];
      if (!isLiveConfigTarget(target) || hasExclusiveWxFlag(wr.arguments[2])) {
        continue;
      }
      const pos = wr.getStart(file);
      if (!reportedCalls.has(pos)) {
        reportedCalls.add(pos);
        findings.push({
          line: file.getLineAndCharacterOfPosition(pos).line + 1,
          message:
            "non-atomic direct write to live config/membership file: write to a staged temp file, fsync, and atomically rename into place",
        });
      }
    }
  }
  inspectContainer(file);

  return findings.sort((a, b) => a.line - b.line);
}
