import { createRequire } from "node:module";
import { z } from "zod";
import { createHash } from "node:crypto";
import { parse, registerDynamicLanguage, type SgNode } from "@ast-grep/napi";
import java from "@ast-grep/lang-java";
import kotlin from "@ast-grep/lang-kotlin";
import python from "@ast-grep/lang-python";
import bash from "@ast-grep/lang-bash";
import go from "@ast-grep/lang-go";
import csharp from "@ast-grep/lang-csharp";
import rust from "@ast-grep/lang-rust";
import swift from "@ast-grep/lang-swift";
import dart from "@ast-grep/lang-dart";

const grammars = { java, kotlin, python, bash, go, csharp, rust, swift, dart };
let registered = false;
const packageInfo = createRequire(import.meta.url);
function version(id: string, license: string) {
  return z
    .object({ version: z.string(), license: z.literal(license) })
    .parse(packageInfo(id + "/package.json")).version;
}
export function parserProfile(language: string) {
  const engine = version("@ast-grep/napi", "MIT");
  const grammar = Object.hasOwn(grammars, language)
    ? version("@ast-grep/lang-" + language, "ISC")
    : engine;
  return { engine, grammar };
}
const declarations = new Set([
  "function_declaration",
  "method_declaration",
  "method_definition",
  "function_definition",
  "function_item",
  "arrow_function",
  "function_expression",
  "local_function_statement",
]);
const decisions = new Set([
  "if",
  "for",
  "while",
  "case",
  "catch",
  "&&",
  "||",
  "elif",
  "guard",
  "match_arm",
]);
const names = new Set([
  "identifier",
  "simple_identifier",
  "variable_name",
  "field_identifier",
  "property_identifier",
]);
function digest(values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
function summarize(node: SgNode) {
  const tokens: string[] = [],
    canonical: string[] = [];
  const symbols = new Map<string, number>();
  const pending = [node];
  let complexity = 1;
  while (pending.length) {
    const current = pending.pop();
    if (!current || String(current.kind()).includes("comment")) continue;
    if (decisions.has(String(current.kind()))) complexity++;
    if (!current.isLeaf()) {
      pending.push(...current.children().reverse());
      continue;
    }
    const value = current.text();
    tokens.push(value);
    if (names.has(String(current.kind()))) {
      if (!symbols.has(value)) symbols.set(value, symbols.size);
      canonical.push("id:" + String(symbols.get(value)));
    } else canonical.push("token:" + value);
  }
  const { start, end } = node.range();
  return {
    line: start.line + 1,
    end: end.line + 1,
    column: start.column + 1,
    complexity,
    size: tokens.length,
    exact: digest(tokens),
    shape: digest(canonical),
  };
}

/** Transient, per-scan fingerprints. Never serialize these into customer reports. */
export function indexSymbols(language: string, source: string) {
  if (!registered) {
    registerDynamicLanguage(grammars);
    registered = true;
  }
  const pending = [parse(language, source).root()];
  const result: ReturnType<typeof summarize>[] = [];
  let remaining = 100000;
  while (pending.length) {
    const current = pending.pop();
    if (!current) break;
    const kind = String(current.kind());
    if (
      --remaining < 0 ||
      kind === "ERROR" ||
      (current.isLeaf() && !current.text() && current.parent())
    )
      throw new Error("Unsupported syntax");
    const children = current.children();
    if (children.length > remaining) throw new Error("Index limit");
    pending.push(...children.reverse());
    if (
      language === "dart" ? kind === "function_body" : declarations.has(kind)
    ) {
      const body =
        current.field("body") ??
        children.find((n) => n.kind() === "function_body") ??
        current;
      const symbol = summarize(body);
      remaining -= symbol.size;
      if (remaining < 0) throw new Error("Index limit");
      result.push(symbol);
    }
  }
  return result;
}
