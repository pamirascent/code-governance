import { Parser } from "htmlparser2";
import { parseDocument, visit, isNode, isScalar } from "yaml";
import { typescript } from "../hooks/typescript.js";
import { matches, testGlobs } from "./shared.js";
import { lineLocator, parse, walk } from "./syntax.js";
import { scanCopy } from "./screen-policy.js";
import { checkAccess, privateProduct } from "./wave-access.js";
import { checkMigration } from "./wave-sql.js";

/** @typedef {(rule:string,index:number,message:string)=>void} Report */
/** @typedef {NonNullable<import("./index.js").GuardrailsConfig["wave89"]>} Options */

/** @param {string} source @param {Report} report */
function tokens(source, report) {
  const active = source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    (m) => " ".repeat(m.length),
  );
  for (const hit of active.matchAll(/:root(?![\w-])(?=[^{};]*\{)/gi))
    report(
      "v8-no-root",
      hit.index,
      "DR-130 / AR-095: Scope tokens to .bps-ui-v8 or html.bps-ui-v8.",
    );
}

/** @param {string} source @param {string} path @param {Report} report */
function shell(source, path, report) {
  const reject = /** @param {number} i */ (i) =>
    report(
      "shell-strict-csp",
      i,
      "AR-095: Use an external script, escaped children and CSS classes.",
    );
  if (/\.(?:html?|astro)$/i.test(path)) {
    let script = -1;
    const parser = new Parser({
      onopentag(tag, attrs) {
        script =
          tag === "script" && !attrs.src?.trim() ? parser.startIndex : -1;
      },
      onattribute(name) {
        if (["style", "dangerouslysetinnerhtml"].includes(name))
          reject(parser.startIndex);
      },
      ontext(body) {
        if (script >= 0 && body.trim()) {
          reject(script);
          script = -1;
        }
      },
      onclosetag() {
        script = -1;
      },
    });
    parser.end(source);
    return;
  }
  const ts = typescript();
  const file = parse(source, path);
  walk(file, (node) => {
    if (
      (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
      /<[a-z]/i.test(node.text)
    ) {
      const start = node.getStart(file) + 1;
      shell(node.text, "fragment.html", (rule, at, message) =>
        report(rule, start + at, message),
      );
    }
    if (
      ts.isJsxAttribute(node) &&
      /^(?:style|dangerouslySetInnerHTML)$/i.test(node.name.getText(file))
    )
      reject(node.getStart(file));
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(file).replace(/['"]/g, "") === "dangerouslySetInnerHTML"
    )
      reject(node.getStart(file));
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(file).toLowerCase() === "script" &&
      node.children.some((c) => c.getText(file).trim()) &&
      !node.openingElement.attributes.properties.some(
        (a) =>
          ts.isJsxAttribute(a) &&
          a.name.getText(file) === "src" &&
          a.initializer &&
          (!ts.isStringLiteral(a.initializer) || a.initializer.text.trim()),
      )
    )
      reject(node.getStart(file));
  });
}

const tone =
  /\b(?:for dummies|even a non[- ]coder|obviously|stop guessing|you (?:should have|should know|forgot to|must learn|failed to)|didn.t you read)\b/i;
const history =
  /^\s*(?:<!--\s*(?:historical|migration-note):\s*\S.*-->|\/\/\s*(?:historical|migration-note):\s*\S.*|\/\*\s*(?:historical|migration-note):\s*\S.*\*\/)\s*$/i;
/** @param {string} source @param {string} path @param {Report} report @param {Options} options */
function copy(source, path, report, options) {
  const lines = source.split("\n");
  const locate = lineLocator(source);
  scanCopy(
    source,
    /\.(?:mdx|htm|txt)$/i.test(path) ? "copy.md" : path,
    (text, index) => {
      for (const hit of text.matchAll(/\bQA\s+Community(?:\s+Labs)?\b/gi)) {
        const at = index + hit.index;
        if (!history.test(lines[locate(at) - 2] ?? ""))
          report(
            "community-name",
            at,
            "AG-34: Use Community or Community Labs.",
          );
      }
      const normalized = text.toLowerCase().replace(/\s+/g, " ");
      const banned = options.denyPhrases?.find((p) =>
        normalized.includes(p.toLowerCase()),
      );
      const at = banned
        ? text.toLowerCase().indexOf(banned.toLowerCase())
        : tone.exec(text)?.index;
      if (at !== undefined || tone.test(normalized))
        report(
          "peer-grade-copy",
          index + Math.max(0, at ?? 0),
          "AG-35: Describe what happened and the next action without blaming or lecturing.",
        );
    },
  );
}

/** @param {string} source @param {Report} report */
function lane(source, report) {
  const doc = parseDocument(source);
  visit(doc, {
    Pair(_, pair) {
      if (
        !isNode(pair.value) ||
        !isScalar(pair.key) ||
        !["run", "script", "command"].includes(String(pair.key.value))
      )
        return;
      visit(pair.value, {
        Scalar(_, node) {
          const body = String(node.value);
          const start = node.range?.[0] ?? 0;
          let cursor = start;
          for (const hit of body.matchAll(
            /(?<![^\s;&|])pnpm\s+(?:run\s+)?check(?=\s|$|[;&|])/gm,
          )) {
            const at = source.indexOf(hit[0], cursor);
            if (at >= 0) cursor = at + hit[0].length;
            const prefix =
              body
                .slice(0, hit.index)
                .split(/[\n;&|]/)
                .pop()
                ?.trim() ?? "";
            // Require a command position. Quoted examples, comments and prose are not invocations.
            if (
              prefix &&
              !prefix
                .split(/\s+/)
                .every((word) =>
                  /^(?:env|exec|time|sudo|command|if|then|!|\w+=\S+)$/.test(
                    word,
                  ),
                )
            )
              continue;
            report(
              "affected-tests-only",
              at >= 0 ? at : start,
              "AR-087: Run affected suites through checked-test.mjs instead of a routine full check.",
            );
          }
        },
      });
    },
  });
}

/** @type {import("./shared.js").Rule} */
function wavePolicies(repo, config) {
  const options = config.wave89 ?? {};
  /** @type {import("./shared.js").Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (matches(path, testGlobs)) continue;
    const css =
      /\.s?css$/i.test(path) &&
      matches(path, [
        "**/packages/ui-web/src/v8/**",
        ...(options.v8Paths ?? []),
      ]);
    const sql = /(?:^|\/)migrations\/.*\.sql$/i.test(path);
    const ci =
      /(?:^|\/)(?:\.github\/workflows\/|ci\/|ci|\.gitlab-ci).*\.ya?ml$/i.test(
        path,
      );
    const ui = /\.(?:[cm]?[jt]sx?|html?|astro)$/i.test(path);
    const protectedShell =
      ui &&
      (/(?:^|[/._-])(?:shell|auth|portal|login|sign-in)(?:[/._-]|$)/i.test(
        path,
      ) ||
        /(?:Shell|Portal|Auth)(?:Page|Layout|Shell)?\.[jt]sx?$/.test(path) ||
        matches(path, options.shellPaths ?? []));
    const visible =
      !/(?:^|\/)skills\//.test(path) &&
      (ui || /\.(?:mdx?|txt|json)$/i.test(path)) &&
      (/\.(?:tsx|jsx|html?|mdx?|astro)$/i.test(path) ||
        /(?:^|[/._-])(?:ui|web|frontend|copy|docs|locales|i18n|pages|components|portal)(?:[/._-]|$)/i.test(
          path,
        ) ||
        matches(path, [
          ...(config.designSystem?.paths ?? []),
          ...(options.copyPaths ?? []),
        ]));
    const access = /\.(?:[cm]?[jt]sx?|json)$/i.test(path);
    const selected = css || sql || ci || protectedShell || visible;
    if (!selected && !access) continue;
    const source = repo.read(path);
    if (!selected && !privateProduct.test(path) && !privateProduct.test(source))
      continue;
    const locate = lineLocator(source);
    const lines = source.split("\n");
    /** @type {Report} */
    const report = (rule, index, message) => {
      const line = locate(index);
      findings.push({
        rule,
        path,
        line,
        message,
        text: lines[line - 1]?.trim(),
        ...(rule === "affected-tests-only" ? { severity: "warning" } : {}),
      });
    };
    if (css) tokens(source, report);
    if (sql) checkMigration(source, path, report, options.allowedSchemas);
    if (ci && !/(?:^|\/)(?:release|nightly|rc)\.ya?ml$/i.test(path))
      lane(source, report);
    if (protectedShell) shell(source, path, report);
    if (visible) copy(source, path, report, options);
    if (access) checkAccess(source, path, report, options.ownerGates);
  }
  return findings;
}
export const waveRules = [wavePolicies];
