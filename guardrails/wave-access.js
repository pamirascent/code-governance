import { typescript } from "../hooks/typescript.js";
import { parse, walk } from "./syntax.js";
export const privateProduct = /singularity|founder[ _-]?os/i;
const message =
  "AR-088: Require OWNER_INTERNAL_ONLY on this registration and remove public or unauthenticated access.";
/** @param {string} source @param {string} path @param {import("./ar085-ar096-rules.js").Report} report @param {string[]} [approved] */
export function checkAccess(source, path, report, approved = []) {
  const scoped = privateProduct.test(path);
  if (!scoped && !privateProduct.test(source)) return;
  if (
    !/route|manifest|controller|registr/i.test(path) &&
    !/\b(?:path|route|prefix|url|basePath|registerRoute|get|post|put|delete|patch|use|Route)\b/.test(
      source,
    )
  )
    return;
  const ts = typescript();
  const file = parse(source, path);
  const gates = new Set([
    "OWNER_INTERNAL_ONLY",
    ...approved.filter((g) => !/public|anonymous|unauthenticated/i.test(g)),
  ]);
  let registrations = 0;
  // A product manifest can declare relative routes without repeating its product ID.
  const products = new Set();
  walk(file, (node) => {
    const jsx =
      ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node);
    if (
      ts.isObjectLiteralExpression(node) ||
      (jsx && /Route$/.test(node.tagName.getText(file)))
    ) {
      let target = false,
        registration = false,
        guard = false,
        open = false;
      for (const field of jsx ? node.attributes.properties : node.properties) {
        if (ts.isSpreadAssignment(field) || ts.isJsxSpreadAttribute(field)) {
          guard = false;
          open = true;
          continue;
        }
        if (!ts.isPropertyAssignment(field) && !ts.isJsxAttribute(field))
          continue;
        const name = field.name.getText(file).replace(/['"]/g, "");
        const raw = field.initializer;
        const v = raw && ts.isJsxExpression(raw) ? raw.expression : raw;
        if (!v) {
          if (/public|anonymous|unauthenticated|skipAuth/i.test(name))
            open = true;
          continue;
        }
        const value = ts.isStringLiteralLike(v) ? v.text : v.getText(file);
        if (
          /^(?:path|prefix|route|url|id|product|name|productId|basePath|component)$/i.test(
            name,
          )
        ) {
          registration = !/^(?:id|name|component)$/i.test(name) || scoped;
          if (privateProduct.test(value)) target = true;
        }
        if (
          /^(?:guard|gate|access|auth|visibility|policy|accessLevel)$/i.test(
            name,
          )
        ) {
          if (
            (ts.isIdentifier(v) ||
              ts.isStringLiteralLike(v) ||
              ts.isPropertyAccessExpression(v)) &&
            gates.has(ts.isPropertyAccessExpression(v) ? v.name.text : value)
          )
            guard = true;
          else if (
            /public|anonymous|unauthenticated|none|false/i.test(value) ||
            /^(guard|gate)$/i.test(name)
          )
            open = true;
        }
        if (
          /^(?:public|isPublic|anonymous|allowAnonymous|allowUnauthenticated|unauthenticated|skipAuth)$/i.test(
            name,
          ) &&
          v.kind !== ts.SyntaxKind.FalseKeyword
        )
          open = true;
        if (
          /^(?:requiresAuth|authRequired|authenticated|requireAuth)$/i.test(
            name,
          ) &&
          v.kind !== ts.SyntaxKind.TrueKeyword
        )
          open = true;
      }
      if (target) products.add(node);
      const nestedRoute =
        registration &&
        ts.findAncestor(node.parent, (ancestor) => products.has(ancestor)) !==
          undefined;
      if (
        target ||
        nestedRoute ||
        (scoped &&
          (registration ||
            open ||
            guard ||
            ts.isExportAssignment(node.parent) ||
            ts.isVariableDeclaration(node.parent)))
      ) {
        registrations++;
        if (!guard || open)
          report("owner-internal-only", node.getStart(file), message);
      }
    }
    if (
      ts.isCallExpression(node) &&
      /^(?:get|post|put|patch|delete|all|use|registerRoute|route)$/i.test(
        node.expression.getText(file).split(".").pop() ?? "",
      )
    ) {
      const first = node.arguments[0];
      if (
        !first ||
        !ts.isStringLiteralLike(first) ||
        !(scoped || privateProduct.test(first.text))
      )
        return;
      registrations++;
      if (
        node.arguments.some((arg) =>
          /^(?:public|anonymous|allowAnonymous|skipAuth|unauthenticated)$/i.test(
            arg.getText(file),
          ),
        ) ||
        !node.arguments
          .slice(1)
          .some((arg) => ts.isIdentifier(arg) && gates.has(arg.text))
      )
        report("owner-internal-only", node.getStart(file), message);
    }
  });
  if (scoped && /manifest|route/i.test(path) && !registrations)
    report("owner-internal-only", 0, message);
}
