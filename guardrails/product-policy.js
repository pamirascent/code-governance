/** @import ts from "typescript" */
/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {(rule:string,at:number,message:string)=>void} Report */
import { typescript } from "../hooks/typescript.js";
import { parse, walk, lineLocator } from "./syntax.js";
import { matches, testGlobs } from "./shared.js";
const inspectable =
  /token|code[-_.]?(?:view|panel|block|inspector|preview|snippet)|inspector|(?:^|\/)code[./]/i;
const preview = /preview|starter[-_]?free/i;
const locked = /(?<!un)locked|paywall|paid|premium|gated/i;
const mobile = /(?:template|customer|scaffold)/i;
const drm = "DR-112: allow copying from inspectable views.";
const paywall = "AR-070: withhold locked content on the server.";
const signing = "AR-073: inject customer signing settings.";
const persistence =
  "AR-071: keep proprietary data out of durable browser storage.";
const invariant = "AR-073: propagate failed invariant checks.";
const protection =
  "AR-067: disable preview source maps and enforce stage two payment before code export.";

/** @param {ts.Node} node @param {(child:ts.Node)=>boolean} predicate */
function contains(node, predicate) {
  let found = false;
  walk(node, (n) => {
    if (predicate(n)) found = true;
  });
  return found;
}

/** @param {ts.Node} node */
function literal(node) {
  const ts = typescript();
  return ts.isStringLiteralLike(node)
    ? node.text
    : node.kind === ts.SyntaxKind.TrueKeyword
      ? "true"
      : "";
}

/** @param {ts.ObjectLiteralExpression} obj @param {string} key */
function field(obj, key) {
  const ts = typescript();
  for (const prop of obj.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      (literal(prop.name) || prop.name.getText()) === key
    )
      return prop.initializer;
  }
  return undefined;
}

/** @param {ts.Node} node @param {string} path @param {Report} report */
function ui(node, path, report) {
  const ts = typescript();
  if (
    ts.isJsxAttribute(node) &&
    node.name.getText() === "onContextMenu" &&
    inspectable.test(path) &&
    node.initializer &&
    contains(
      node.initializer,
      (n) =>
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "preventDefault",
    )
  ) {
    report("no-anti-copy-drm", node.getStart(), drm);
  }
  if (!ts.isJsxText(node) && !ts.isStringLiteralLike(node)) return;
  let parent = node.parent;
  while (
    ts.isJsxExpression(parent) ||
    ts.isParenthesizedExpression(parent) ||
    (ts.isConditionalExpression(parent) && parent.condition !== node) ||
    (ts.isBinaryExpression(parent) &&
      parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
  )
    parent = parent.parent;
  const child = ts.isJsxElement(parent) || ts.isJsxFragment(parent);
  if (
    !child &&
    !(
      ts.isJsxAttribute(parent) &&
      /^(?:title|placeholder|label|alt|aria-label|children|text|message)$/.test(
        parent.name.getText(),
      )
    )
  )
    return;
  const text = node.text.trim().replace(/\s+/g, " ");
  if (
    child &&
    /^Loading(?:\.{3}|…)$/.test(text) &&
    !ts.findAncestor(
      node,
      (n) =>
        ts.isJsxElement(n) &&
        /SmartWait|Skeleton/.test(n.openingElement.tagName.getText()),
    )
  ) {
    report(
      "no-bare-loading-state",
      node.getStart() + node.getText().search(/\S/),
      "DR-100/101: use SingularitySmartWait or a skeleton.",
    );
  }
  if (
    /\b(?:coming soon|not available yet|Release[R]eady|RRDSCRUM94|HIVE-1)\b/i.test(
      text,
    )
  ) {
    report(
      "no-coming-soon-ui",
      node.getStart(),
      "AR-066: remove placeholder or internal copy from rendered UI.",
    );
  }
}

/** @param {ts.ObjectLiteralExpression} obj @param {string} path @param {Report} report */
function objectPolicy(obj, path, report) {
  const ts = typescript();
  /** @param {string} key */
  function value(key) {
    const v = field(obj, key);
    return v ? literal(v) : "";
  }
  if (
    preview.test(path) &&
    /vite.*config|vite\.preview/i.test(path) &&
    ts.isPropertyAssignment(obj.parent) &&
    (literal(obj.parent.name) || obj.parent.name.getText()) === "build" &&
    /^(true|inline|hidden)$/.test(value("sourcemap"))
  ) {
    report(
      "preview-ip-protection-gate",
      field(obj, "sourcemap")?.getStart() ?? obj.getStart(),
      protection,
    );
  }
  if (inspectable.test(path) && value("userSelect") === "none")
    report("no-anti-copy-drm", obj.getStart(), drm);
  if (
    preview.test(path) &&
    locked.test(
      path +
        " " +
        (ts.findAncestor(obj, ts.isVariableDeclaration)?.name.getText() ?? "") +
        " " +
        (ts.findAncestor(obj, ts.isFunctionDeclaration)?.name?.text ?? "") +
        " " +
        (ts
          .findAncestor(obj, ts.isConditionalExpression)
          ?.condition.getText() ?? "") +
        " " +
        (ts.findAncestor(obj, ts.isBinaryExpression)?.left.getText() ?? ""),
    ) &&
    value("pointerEvents") === "none" &&
    [value("filter"), value("backdropFilter")].some((v) => /\bblur\(/.test(v))
  )
    report("no-css-blur-paywall", obj.getStart(), paywall);
  if (
    /orchestrat|swarm|dag\b/i.test(path) &&
    (/^(peer-to-peer|p2p|mesh|all-to-all)$/i.test(value("topology")) ||
      value("peerToPeer") === "true")
  ) {
    const agents =
      field(obj, "agents") ?? field(obj, "peers") ?? field(obj, "agentCount");
    if (
      agents &&
      (ts.isArrayLiteralExpression(agents)
        ? agents.elements.length
        : Number(agents.getText())) > 4
    )
      report(
        "no-chatty-swarm-loop",
        obj.getStart(),
        "AR-069: limit peer meshes to four agents.",
      );
  }
}

/** @param {ts.Node} node */
function assertion(node) {
  const ts = typescript();
  return (
    ts.isCallExpression(node) &&
    /assert|expect|verify|check|require/i.test(node.expression.getText()) &&
    /security|rbac|pii|financ|payment|billing|permission|authoriz/i.test(
      node.getText(),
    )
  );
}
/** @param {ts.Node} node */
function pass(node) {
  const ts = typescript();
  if (ts.isObjectLiteralExpression(node)) {
    const status =
      field(node, "status") ?? field(node, "passed") ?? field(node, "success");
    return !!status && /^(true|pass|passed|success)$/i.test(literal(status));
  }
  return (
    /^(true|pass|passed|success)$/i.test(literal(node)) ||
    (ts.isCallExpression(node) &&
      /(?:^|\.)pass$/i.test(node.expression.getText()))
  );
}
/** @param {ts.Node} n */
function returnsPass(n) {
  const ts = typescript();
  return (
    (ts.isReturnStatement(n) && !!n.expression && pass(n.expression)) ||
    (ts.isArrowFunction(n) && pass(n.body))
  );
}

/** @param {ts.Node} n */
function proprietary(n) {
  const ts = typescript();
  return (
    (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) &&
    /(?:\bspecs?\b|(?:design|product|project|proprietary|api)specs?\b|specification|tokens?|test[-_ ]?matri(?:x|ces))/i.test(
      n.text,
    )
  );
}

/** @param {ts.CallExpression} call @param {Report} report */
function calls(call, report) {
  const ts = typescript();
  const target = call.expression.getText();
  const method = ts.isPropertyAccessExpression(call.expression)
    ? call.expression.name.text
    : target;
  if (
    /(?:^|\.)(?:localStorage\.setItem|store\.put)$|(?:indexedDB|objectStore|idb|\bcaches?\b|serviceWorker).*\.(?:put|add|set|addAll|setItem)$/i.test(
      target,
    ) &&
    contains(call, proprietary)
  ) {
    report("no-local-spec-persistence", call.getStart(), persistence);
  }
  if (
    /heal|recover/i.test(method) &&
    call.arguments.some((a) => contains(a, assertion)) &&
    call.arguments.slice(1).some((a) => contains(a, returnsPass) || pass(a))
  )
    report("no-self-heal-invariant-override", call.getStart(), invariant);
}

/** @param {ts.Node} node @param {string} path @param {Report} report */
function code(node, path, report) {
  const ts = typescript();
  if (ts.isCallExpression(node)) calls(node, report);
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    /^(?:window\.)?localStorage[.[]/.test(node.left.getText()) &&
    contains(node, proprietary)
  ) {
    report("no-local-spec-persistence", node.getStart(), persistence);
  }
  if (ts.isObjectLiteralExpression(node)) objectPolicy(node, path, report);
  if (
    ts.isTryStatement(node) &&
    node.catchClause &&
    contains(node.tryBlock, assertion) &&
    node.catchClause.block.statements.some(returnsPass)
  )
    report(
      "no-self-heal-invariant-override",
      node.catchClause.getStart(),
      invariant,
    );
  if (
    ts.isWhileStatement(node) &&
    /orchestrat|swarm|dag\b/i.test(path) &&
    /^(true|1)$/.test(node.expression.getText()) &&
    !contains(
      node.statement,
      (n) =>
        ts.isBreakStatement(n) ||
        ts.isReturnStatement(n) ||
        ts.isThrowStatement(n),
    )
  )
    report(
      "no-chatty-swarm-loop",
      node.getStart(),
      "AR-069: bound autonomous orchestration loops.",
    );
  if (
    ts.isPropertyAccessExpression(node) &&
    /^(email|phone)$/.test(node.name.text) &&
    /(?:^|\.)(?:member|teamMember|projectMember)$/i.test(
      node.expression.getText(),
    ) &&
    ((ts.isPropertyAssignment(node.parent) &&
      node.parent.initializer === node) ||
      ts.isReturnStatement(node.parent) ||
      (ts.isArrowFunction(node.parent) && node.parent.body === node))
  ) {
    const scope =
      path +
      " " +
      (ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text ?? "") +
      " " +
      (ts.findAncestor(node, ts.isVariableDeclaration)?.name.getText() ?? "") +
      " " +
      (ts.findAncestor(node, ts.isMethodDeclaration)?.name.getText() ?? "");
    if (
      /public|consumer/i.test(scope) &&
      /preview|serializ|dto|presenter/i.test(scope)
    )
      report(
        "no-client-pii-leak",
        node.getStart(),
        "AR-064: mask member contact fields by role.",
      );
  }
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isFunctionExpression(node)) &&
    node.body
  ) {
    const name =
      node.name?.getText() ??
      (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : "");
    const route =
      ts.isCallExpression(node.parent) &&
      /\.(?:get|post|put|all)$/i.test(node.parent.expression.getText()) &&
      node.parent.arguments.at(-1) === node &&
      node.parent.arguments[0];
    if (
      ((route &&
        /(?:^|\/)(?:code[-_/]?export|export[-_/]?code)(?:\/|$)/i.test(
          literal(route),
        )) ||
        /^(?:handle)?(?:exportCode|codeExport)(?:Handler)?$/i.test(name) ||
        (/code[-_/]?export|export[-_/]?code/i.test(path) &&
          (/^(?:GET|POST|handler|handleRequest)$/.test(name) ||
            ts.isExportAssignment(node.parent) ||
            (ts.isFunctionDeclaration(node) &&
              !!node.modifiers?.some(
                (m) => m.kind === ts.SyntaxKind.DefaultKeyword,
              ))))) &&
      !contains(
        route ? node.parent : node.body,
        (n) =>
          (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) &&
          n.text === "STAGE2_PAYMENT_REQUIRED",
      )
    )
      report("preview-ip-protection-gate", node.getStart(), protection);
  }
}
/** @param {string} path @param {string} source @param {Report} report */
function config(path, source, report) {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, (m) =>
    m.replace(/[^\n]/g, " "),
  );
  if (/\.s?css$/i.test(path)) {
    for (const match of clean.matchAll(/(?:^|[{}])([^{}]*)\{([^{}]*)(?=\})/g)) {
      const selector = match[1] ?? "",
        body = match[2] ?? "";
      const at = match.index + match[0].indexOf("{");
      if (
        inspectable.test(path + selector) &&
        /\buser-select\s*:\s*none\b/i.test(body)
      )
        report("no-anti-copy-drm", at, drm);
      if (
        preview.test(path + selector) &&
        locked.test(path + selector) &&
        /\bfilter\s*:\s*blur\(/i.test(body) &&
        /pointer-events\s*:\s*none\b/i.test(body)
      )
        report("no-css-blur-paywall", at, paywall);
    }
  }
  if (
    mobile.test(path) &&
    /mobile|ios|android|pbxproj|gradle|xcconfig|app\.json/i.test(path)
  ) {
    for (const m of clean.matchAll(
      /^[^/\n#]*(?:(?:DEVELOPMENT_TEAM|appleTeamId|teamId)["']?\s*[:=]\s*["']?[A-Z0-9]{10}\b|(?:storeFile|keystore(?:Path|File)?)["']?\s*[:=]?\s*(?:file\s*\()?\s*["']?[\w./-]+\.(?:jks|keystore)\b)/gm,
    ))
      report("no-bps-store-team-id", m.index, signing);
  }
}

/** @param {import("./shared.js").RepoFiles} repo */
export function productPolicy(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !/\.(?:[cm]?[jt]sx?|s?css|gradle(?:\.kts)?|pbxproj|xcconfig|properties|json|ya?ml)$/i.test(
        path,
      ) ||
      /(?:^|\/)(?:fixtures|__fixtures__|docs|changelog[^/]*|tests?|__tests__)(?:\/|$)|\.(?:stories|fixture|d)\./i.test(
        path,
      ) ||
      matches(path, testGlobs)
    )
      continue;
    const source = repo.read(path);
    const locate = lineLocator(source);
    const lines = source.split("\n");
    /** @type {Report} */
    const report = (rule, at, message) => {
      const line = locate(at);
      findings.push({
        rule,
        path,
        line,
        message,
        text: lines[line - 1]?.trim() ?? "",
      });
    };
    if (mobile.test(path) || /\.s?css$/i.test(path))
      config(path, source, report);
    if (!/\.[cm]?[jt]sx?$/i.test(path)) continue;
    walk(parse(source, path), (node) => {
      ui(node, path, report);
      code(node, path, report);
    });
  }
  return findings;
}
