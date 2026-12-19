// Static and AST policy guards for AR-074 to AR-084 (model, secret path, and immutable table rules).
import { typescript } from "../hooks/typescript.js";
import {
  docOrConfigDir,
  isExcludedRuntime,
  jsExt,
  pythonStringLiterals,
  templateStaticText,
  visitRuntimeStrings,
} from "./ar074-ar084-syntax.js";
import { matches } from "./shared.js";
import { lineLocator, parse, stripCommentsByLine, walk } from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const retiredModels = [
  ["gemini", "2.5", "pro"].join("-"),
  ["gemini", "omni", "1.1", "flash"].join("-"),
  ["gemini", "embedding", "2", "preview"].join("-"),
];
const retiredModelPattern = new RegExp(
  `(?<![a-z0-9._-])(?:${retiredModels.map((m) => m.replaceAll(".", "\\.")).join("|")})(?:-(?:00\\d|latest|exp))?(?![a-z0-9._-])`,
  "i",
);
const retiredModelMsg =
  "AR-077: retired Dec 2026 Gemini model ID in runtime code; route via current Logical Model Router configuration.";

const secretWord = "secrets";
const apiKeySlug = ["gemini", "api", "key"].join("-");
const personalSecretPatterns = [
  new RegExp(
    `(?:~|\\.\\.?|\\/(?:Users|home)\\/[^/\\s"'\`]+(?:\\/[^/\\s"'\`]+)*)\\/${secretWord}(?:\\/[A-Za-z0-9._-]+)?`,
    "i",
  ),
  new RegExp(`(?:^|["'\`\\s=:(,])\\/${secretWord}\\/[A-Za-z0-9._-]+`, "i"),
  new RegExp(
    `(?:^|["'\`\\s=:(,])${secretWord}\\/(?:gemini[-_]api[-_]key|[\\w.-]*(?:poc|local|dev)[\\w.-]*|[\\w.-]+\\.(?:key|pem|json|env|txt))`,
    "i",
  ),
  new RegExp(
    `\\/(?!(?:run|var\\/run)\\/)[A-Za-z0-9._-]+\\/${secretWord}\\/(?:${apiKeySlug}|gemini_api_key|[\\w.-]*(?:poc|local)[\\w.-]*)`,
    "i",
  ),
];
const secretPathMsg =
  "AR-079: local dev/POC secret path in deploy or hosted runtime code; load secrets from AWS Secrets Manager.";

const immutableTables = [
  "hive_doc_versions",
  "hive_video_versions",
  "ledger_audit_events",
];
const tableGroup = `(?:["\`\\[]?[A-Za-z_][\\w$]*["\`\\]]?\\.)?["\`\\[]?(?:${immutableTables.join("|")})["\`\\]]?(?=[\\s;),]|$)`;
const mutableSqlPattern = new RegExp(
  `\\b(?:UPDATE\\s+(?:ONLY\\s+)?|DELETE\\s+(?:FROM\\s+)?(?:ONLY\\s+)?)${tableGroup}`,
  "i",
);
const ormMutateMethod = /^(?:update|delete|updateTable|deleteFrom)$/i;
const immutableOrmTarget =
  /^(?:hive_?doc_?versions|hive_?video_?versions|ledger_?audit_?events)$/i;
const immutableTableMsg =
  "AR-083: immutable Hive version and audit ledger tables forbid UPDATE/DELETE; append a child version row instead.";

/**
 * AR-077: Flag retired Dec 2026 auto-routed Gemini model IDs in runtime code.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noDeprecatedDec2026GeminiModels(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (isExcludedRuntime(path) || docOrConfigDir.test(path)) continue;
    const source = repo.read(path);
    if (!/gemini-/i.test(source)) continue;
    /** @type {number[]} */
    const hitLines = [];
    if (jsExt.test(path)) {
      visitRuntimeStrings(source, path, (text, _node, line) => {
        if (retiredModelPattern.test(text)) hitLines.push(line);
      });
    } else if (path.endsWith(".py")) {
      for (const { text, line } of pythonStringLiterals(source)) {
        if (retiredModelPattern.test(text)) hitLines.push(line);
      }
    }
    if (hitLines.length === 0) continue;
    const lines = source.split("\n");
    for (const line of hitLines) {
      findings.push({
        rule: "no-deprecated-dec2026-gemini-models",
        path,
        line,
        message: retiredModelMsg,
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

const deployTargetGlobs = [
  "**/*.{tf,tfvars,hcl,tftpl,pkr.hcl,service,sh,bash,zsh,py,yml,yaml,json,toml}",
  "**/{Dockerfile,Dockerfile.*,*.Dockerfile,.env,.env.*}",
  "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
];

/**
 * AR-079: Block local dev/POC secret paths inside Terraform, Dockerfiles, deploy scripts, and hosted runtime code.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noPersonalSecretPathInDeploy(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !matches(path, deployTargetGlobs) ||
      isExcludedRuntime(path) ||
      docOrConfigDir.test(path)
    )
      continue;
    const source = repo.read(path);
    if (!source.toLowerCase().includes(secretWord)) continue;
    const lines = source.split("\n");
    /** @type {number[]} */
    const hitLines = [];
    if (jsExt.test(path)) {
      visitRuntimeStrings(source, path, (text, _node, line) => {
        if (personalSecretPatterns.some((re) => re.test(text)))
          hitLines.push(line);
      });
    } else {
      const active = stripCommentsByLine(source, path);
      for (let i = 0; i < active.length; i += 1) {
        if (personalSecretPatterns.some((re) => re.test(active[i] ?? "")))
          hitLines.push(i + 1);
      }
    }
    for (const line of hitLines) {
      findings.push({
        rule: "no-personal-secret-path-in-deploy",
        path,
        line,
        message: secretPathMsg,
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

/**
 * AR-083: Detect SQL UPDATE/DELETE or ORM mutations on immutable Hive version and audit ledger tables.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noMutableHiveVersionOverwrite(repo) {
  const ts = typescript();
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      isExcludedRuntime(path) ||
      docOrConfigDir.test(path) ||
      !/\.(?:sql|[cm]?[jt]sx?|py|sh|bash)$/i.test(path)
    )
      continue;
    const source = repo.read(path);
    if (!/hive_?(?:doc|video)_?versions|ledger_?audit_?events/i.test(source))
      continue;
    const lines = source.split("\n");
    const hitLines = new Set();
    if (jsExt.test(path)) {
      const file = parse(source, path);
      const locate = lineLocator(source);
      walk(file, (node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression)
        ) {
          const arg = node.arguments[0];
          if (ormMutateMethod.test(node.expression.name.text) && arg) {
            const name = ts.isIdentifier(arg)
              ? arg.text
              : ts.isPropertyAccessExpression(arg)
                ? arg.name.text
                : ts.isStringLiteralLike(arg)
                  ? arg.text
                  : "";
            if (immutableOrmTarget.test(name))
              hitLines.add(locate(node.getStart(file)));
          }
        }
        const sql = templateStaticText(node, file);
        if (
          sql &&
          !(
            ts.isTemplateLiteralToken(node) &&
            ts.isTemplateExpression(node.parent)
          )
        ) {
          const match = mutableSqlPattern.exec(sql);
          if (match) {
            const baseLine = locate(node.getStart(file));
            const delta = sql.slice(0, match.index).split("\n").length - 1;
            hitLines.add(baseLine + delta);
          }
        }
      });
    } else {
      const active = stripCommentsByLine(source, path);
      for (let i = 0; i < active.length; i += 1) {
        if (mutableSqlPattern.test(active[i] ?? "")) hitLines.add(i + 1);
      }
    }
    for (const line of [...hitLines].sort((a, b) => a - b)) {
      findings.push({
        rule: "no-mutable-hive-version-overwrite",
        path,
        line,
        message: immutableTableMsg,
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

export const ar074Ar084Rules = [
  noDeprecatedDec2026GeminiModels,
  noPersonalSecretPathInDeploy,
  noMutableHiveVersionOverwrite,
];
