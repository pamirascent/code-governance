/** @import ts from "typescript" */
import { typescript } from "../hooks/typescript.js";
import { parse, walk } from "./syntax.js";
import {
  acceptanceTest,
  evidenceTest,
  matches,
  sourceGlob,
  testGlobs,
  generatedGlobs,
} from "./shared.js";

/** @typedef {import("./shared.js").Finding} Finding */
const header =
  /^\/\/ Test classification: (unit|component|contract|integration|e2e)\r?\n\/\/ Review status: Not Reviewed\r?\n\/\/ Evidence: (synthetic|real)\r?\n\/\/ Scope: \S[^\r\n]*(?:\r?\n|$)/;
const caseId = /^\[([A-Z][A-Z0-9_-]*-\d+)\](?:\s|$)/;

/** @param {ts.Node} node */
function replacement(node) {
  const ts = typescript();
  if (
    ts.isFunctionDeclaration(node) ||
    (ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isArrowFunction(node.initializer))
  ) {
    if (
      /^(parseCsv|csvRows|parseYaml|adfToText|stableStringify|canonicalJson)$/i.test(
        node.name?.getText() ?? "",
      ) &&
      /\.(split|sort|reduce|replace|map)\(|\b(for|while)\s*\(/.test(
        node.getText(),
      )
    )
      return "Use a maintained parser, serializer or canonicalization library.";
  }
  if (
    ts.isBinaryExpression(node) &&
    ["===", "==", "!==", "!="].includes(node.operatorToken.getText()) &&
    ts.isStringLiteralLike(node.right) &&
    /^Object\.keys\([^)]+\)\.sort\(\)\.join\(/.test(node.left.getText())
  )
    return "Validate with a schema library.";
  if (!ts.isCallExpression(node)) return;
  const name = node.expression.getText().split(".").at(-1) ?? "";
  const first = node.arguments[0];
  const value =
    first && (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))
      ? ts.isTemplateExpression(first)
        ? first.head.text
        : first.text
      : "";
  if (
    /^(exec|spawn|execFile)(Sync)?$/.test(name) &&
    /^(aws|az|gh|gcloud)(\s|$)/.test(value)
  )
    return "Use the provider SDK instead of spawning a cloud CLI.";
  if (
    /^(fetch|get|post|request)$/.test(name) &&
    /^https:\/\/(api\.github\.com\/|api\.atlassian\.com\/ex\/|[^/]+\.atlassian\.net\/rest\/api\/)/i.test(
      value,
    )
  )
    return "Use the vendor SDK or generated client.";
  if (
    (/^(set|append)$/.test(name) &&
      /^(code_challenge|code_verifier|grant_type)$/.test(value)) ||
    (name === "fetch" && value.includes("/oauth2/token"))
  )
    return "Use a supported OAuth client.";
  if (
    name === "atob" &&
    /token\.split\(["']\.["']\)/i.test(first?.getText() ?? "")
  )
    return "Verify tokens using the identity provider library.";
  if (name === "addEventListener" && value === "hashchange")
    return "Use the application router.";
  if (/^(createCipheriv|createDecipheriv|scrypt)$/.test(name))
    return "Use a supported encryption envelope.";
  return;
}

/** @param {string} source */
function scenarios(source) {
  return source
    .split(/^\s*Scenario(?: Outline)?:\s*/m)
    .slice(1)
    .map((block) => {
      const steps = block
        .split(/\r?\n/)
        .filter((s) => /^\s*(Given|When|Then)\s+\S/.test(s))
        .map((s) => s.trim().split(" ")[0]);
      return {
        id: caseId.exec(block)?.[1],
        valid: steps.join(",") === "Given,When,Then",
      };
    });
}

/**
 * @param {import("./shared.js").RepoFiles} repo
 * @param {import("./shared.js").GuardrailsConfig} config
 * @param {Set<string>} [changed] Header checks only apply to the PR delta.
 */
export function governance(repo, config, changed = new Set(repo.paths)) {
  const ts = typescript();
  /** @type {Finding[]} */
  const hits = [];
  /** @type {Map<string,string>} */
  const cases = new Map();
  /** @type {Map<string,string>} */
  const tests = new Map();
  const generated = generatedGlobs(config);
  /** @param {string} path @param {string} rule @param {string} message @param {number} [line] @param {string} [text] */
  function warn(path, rule, message, line = 1, text = "") {
    hits.push({ rule, path, line, message, text, severity: "warning" });
  }
  for (const path of repo.paths) {
    if (matches(path, generated)) continue;
    if (path.endsWith(".feature")) {
      for (const { id, valid } of scenarios(repo.read(path))) {
        if (!id || !valid || cases.has(id))
          warn(
            path,
            "scenario-case",
            "Give each scenario a unique [CASE-1] and ordered Given, When, Then steps.",
          );
        if (id) cases.set(id, path);
      }
      continue;
    }
    if (
      !matches(path, sourceGlob) ||
      path.endsWith(".py") ||
      path.endsWith(".d.ts")
    )
      continue;
    const acceptance = acceptanceTest(path);
    const isTest = acceptance || matches(path, testGlobs);
    const source = repo.read(path);
    if (
      isTest &&
      changed.has(path) &&
      evidenceTest(path) &&
      !header.test(source)
    )
      warn(
        path,
        "classified-test",
        "Start with classification, review status, evidence and scope.",
      );
    if (isTest && !acceptance) continue;
    const file = parse(source, path);
    const lines = source.split("\n");
    walk(file, (node) => {
      if (acceptance) {
        if (
          ts.isCallExpression(node) &&
          /^(test|it)$/.test(node.expression.getText())
        ) {
          const title = node.arguments[0];
          const id =
            title && ts.isStringLiteralLike(title)
              ? caseId.exec(title.text)?.[1]
              : undefined;
          if (id) tests.set(id, path);
          else
            warn(
              path,
              "scenario-case",
              "Start the acceptance test title with [CASE-1].",
            );
        }
        return;
      }
      const retired =
        (ts.isStringLiteralLike(node) ||
          ts.isTemplateLiteralToken(node) ||
          ts.isJsxText(node)) &&
        /release[ -]?ready/i.test(node.text);
      const message = retired
        ? "Read the brand or domain from configuration."
        : replacement(node);
      if (message) {
        const line = file.getLineAndCharacterOfPosition(node.getStart()).line;
        warn(
          path,
          retired ? "retired-brand-literal" : "official-sdk",
          message,
          line + 1,
          lines[line],
        );
      }
    });
  }
  for (const [id, path] of cases)
    if (!tests.has(id))
      warn(path, "scenario-case", "Missing acceptance test for " + id);
  for (const [id, path] of tests)
    if (!cases.has(id))
      warn(path, "scenario-case", "Missing scenario for " + id);
  return hits;
}
