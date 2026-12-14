// CI curl rule: require `--disable --globoff` and per-variable pinned HTTPS boundary validation on bearer curl URLs.
import {
  evaluateBracketExpr,
  extractVars,
  isParameterizedOrigin,
  isPinnedBoundaryPattern,
  isPinnedRegexPattern,
  joinContinuations,
  originVars,
  shellTokens,
  splitShellStatements,
} from "./ci-curl-syntax.js";
import { alwaysExcluded, matches, skillCopies } from "./shared.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").Rule} Rule */

const ciScriptGlobs = [
  "**/Jenkinsfile*",
  "**/*.{sh,bash}",
  ".github/workflows/*.{yml,yaml}",
  ".github/actions/**/*.{yml,yaml}",
];
const ciCurlExcludedGlobs = [
  ...alwaysExcluded,
  ...skillCopies,
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/testdata/**",
];
const curlValueFlags = new Set(
  (
    "-H --header -o --output -d --data --data-raw --data-binary --data-urlencode -F --form -X --request " +
    "--proto --proto-redir --max-time -m --connect-timeout --retry --retry-delay --retry-max-time -w --write-out " +
    "-u --user -A --user-agent -b --cookie -c --cookie-jar --resolve --cacert --cert --key --config -K -e " +
    "--referer -T --upload-file --connect-to -x --proxy"
  ).split(" "),
);
const failTerminator = /\b(?:exit|return|die|err(?:or)?|abort|fail)\b/i;

const emptyValidation = {
  vars: /** @type {string[]} */ ([]),
  failFast: false,
  sameLineAndVars: /** @type {string[]} */ ([]),
  isNegatedIf: false,
  isPositiveIf: false,
};

/**
 * Extract variables validated by genuine comparison/pattern/regex checks on one logical line.
 *
 * @param {string} trimmed
 */
function lineValidationInfo(trimmed) {
  /** @type {Set<string>} */
  const vars = new Set();
  let matchedComparison = false;
  let hasNegation = false;

  const brackets = [
    ...trimmed.matchAll(/\[\[(.+?)\]\]/g),
    ...trimmed.matchAll(/(?:^|[;&|\s])\[([^[\]]+?)\](?=$|[;&|\s])/g),
    ...trimmed.matchAll(
      /(?:^|[;&|]\s*)test\s+(.+?)(?=(?:\s*(?:&&|\|\||;)|$))/g,
    ),
  ];
  for (const m of brackets) {
    const res = evaluateBracketExpr(m[1] ?? "");
    if (!res) continue;
    matchedComparison = true;
    if (res.hasNegation) hasNegation = true;
    for (const v of res.vars) vars.add(v);
  }

  if (/\bgrep\b/.test(trimmed)) {
    const pipeMatch = /^(.+?)\|\s*grep\b(.*)$/.exec(trimmed);
    const producer = pipeMatch ? (pipeMatch[1] ?? "") : "";
    const grepRest = (pipeMatch ? pipeMatch[2] : trimmed) ?? "";
    const grepCmd = splitShellStatements(grepRest)[0] ?? "";
    const hereMatch = /<<<\s*(.+)$/.exec(grepCmd);
    const inputSource = hereMatch ? (hereMatch[1] ?? "") : producer;
    const grepTokens = shellTokens(grepCmd);
    const hasPinnedGrepPat = grepTokens.some(isPinnedRegexPattern);
    const inputVars = extractVars(inputSource);
    if (hasPinnedGrepPat && inputVars.length === 1 && inputVars[0]) {
      matchedComparison = true;
      vars.add(inputVars[0]);
    }
  }

  for (const m of trimmed.matchAll(
    /\bstartsWith\(\s*([^,()]+?)\s*,\s*["']([^"']+)["']/g,
  )) {
    if (!isPinnedBoundaryPattern(m[2] ?? "", { requireSlash: true })) continue;
    const arg = (m[1] ?? "").trim();
    const ident = /^!?([A-Za-z_][A-Za-z0-9_.]*)$/.exec(arg)?.[1];
    const exprVars = extractVars(arg);
    if (ident || exprVars.length === 1) {
      matchedComparison = true;
      if (ident) vars.add(ident);
      if (exprVars[0]) vars.add(exprVars[0]);
    }
  }

  for (const m of trimmed.matchAll(
    /([A-Za-z_][A-Za-z0-9_.]*)\s*\??\.\s*startsWith\(\s*["']([^"']+)["']/g,
  )) {
    if (!isPinnedBoundaryPattern(m[2] ?? "", { requireSlash: true })) continue;
    matchedComparison = true;
    if (m[1]) vars.add(m[1]);
  }

  for (const m of trimmed.matchAll(
    /([A-Za-z_][A-Za-z0-9_.]*)\s*==~\s*([^\s)]+)/g,
  )) {
    if (!isPinnedRegexPattern(m[2] ?? "")) continue;
    matchedComparison = true;
    if (m[1]) vars.add(m[1]);
  }

  if (!matchedComparison || vars.size === 0) return emptyValidation;
  if (
    /^\s*(?:if|elif)\s+!/.test(trimmed) ||
    /(?:^|\s)!\s+\[\[?/.test(trimmed)
  ) {
    hasNegation = true;
  }
  const hasOrExit = /\|\|\s*(?:exit|return|die|err(?:or)?|abort|fail)\b/i.test(
    trimmed,
  );
  const isIfHeader = /^(?:if|elif)\b/.test(trimmed);
  const inlineIfExits =
    isIfHeader && /\bthen\b/.test(trimmed) && failTerminator.test(trimmed);
  return {
    vars: [...vars],
    failFast:
      (!isIfHeader && hasOrExit) ||
      (isIfHeader && hasNegation && inlineIfExits),
    sameLineAndVars: !hasNegation && /&&/.test(trimmed) ? [...vars] : [],
    isNegatedIf: isIfHeader && !inlineIfExits && hasNegation,
    isPositiveIf:
      isIfHeader && !inlineIfExits && !hasNegation && !/\bfi\b/.test(trimmed),
  };
}

/**
 * Update assignment tracking (`bearerHeaderVars` and safe origin-preserving `validatedVars`).
 *
 * @param {string} stmt
 * @param {Set<string>} validatedVars
 * @param {Set<string>} bearerHeaderVars
 */
function applyAssignment(stmt, validatedVars, bearerHeaderVars) {
  const assign =
    /^(?:(?:export|local|readonly|declare(?:\s+-[a-zA-Z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=([^=].*|$)/.exec(
      stmt,
    );
  if (!assign || stmt.startsWith("[[") || stmt.startsWith("[")) return;
  const lhs = assign[1] ?? "";
  const rhs = (assign[2] ?? "").trim();

  if (
    /Authorization\s*:\s*Bearer\b/i.test(rhs) ||
    extractVars(rhs).some((v) => bearerHeaderVars.has(v))
  ) {
    bearerHeaderVars.add(lhs);
  } else {
    bearerHeaderVars.delete(lhs);
  }

  const rhsClean = rhs.replace(/^["']|["']$/g, "");
  const safeRhs =
    /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})(?:\/[^\r\n`]*)?$/.exec(
      rhsClean,
    );
  const baseVar = safeRhs?.[1] ?? safeRhs?.[2];
  if (baseVar && !/\$\(/.test(rhsClean) && validatedVars.has(baseVar)) {
    validatedVars.add(lhs);
  } else {
    validatedVars.delete(lhs);
  }
}

/**
 * Split a statement at shell pipes `|` only outside quotes.
 *
 * @param {string} stmt
 */
function splitPipesOutsideQuotes(stmt) {
  /** @type {string[]} */
  const parts = [];
  let start = 0;
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < stmt.length; i += 1) {
    const ch = stmt[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < stmt.length) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "|") {
      parts.push(stmt.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(stmt.slice(start));
  return parts;
}

/**
 * RRDPLAT-608: CI scripts (`Jenkinsfile*`, `.sh`, workflows) sending `Authorization: Bearer` to parameter-controlled
 * `curl` URLs must pass `--disable --globoff` and validate each destination variable against a pinned HTTPS boundary.
 *
 * @type {Rule}
 */
export function ciCurlUnpinnedBearer(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, ciScriptGlobs) && !matches(p, ciCurlExcludedGlobs),
  )) {
    const source = repo.read(path).replace(/\r\n|\r/g, "\n");
    if (
      !/\bcurl\b/.test(source) ||
      !/Authorization\s*:\s*Bearer\b/i.test(source)
    ) {
      continue;
    }
    const isYaml = /\.ya?ml$/i.test(path);
    /** @type {Set<string>} */
    const validatedVars = new Set();
    /** @type {Set<string>} */
    const bearerHeaderVars = new Set();
    /** @type {{ vars: string[]; pinnedMatched: boolean; wildcardSeen: boolean; wildcardExits: boolean; inWildcard: boolean } | null} */
    let caseState = null;
    /** @type {{ kind: "positive" | "negated"; vars: string[]; sawExit: boolean; inElse: boolean }[]} */
    const ifStack = [];

    for (const { line, text } of joinContinuations(source)) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed)) continue;

      if (
        isYaml &&
        (/^\s*jobs\s*:/.test(text) ||
          /^\s{2}[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(text))
      ) {
        validatedVars.clear();
        bearerHeaderVars.clear();
        caseState = null;
        ifStack.length = 0;
      } else if (isYaml && /^\s*-\s+(?:name|uses|run)\s*:/.test(text)) {
        for (const v of [...validatedVars]) {
          if (!v.includes(".")) validatedVars.delete(v);
        }
        bearerHeaderVars.clear();
        caseState = null;
        ifStack.length = 0;
      } else if (
        /^(?:function\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*\s*\(\s*\)\s*\{|def\s+[A-Za-z_]|stage\s*\()/.test(
          trimmed,
        )
      ) {
        validatedVars.clear();
        bearerHeaderVars.clear();
        caseState = null;
        ifStack.length = 0;
      }

      if (/^else\b/.test(trimmed) && ifStack.length > 0) {
        const top = ifStack.at(-1);
        if (top) {
          top.inElse = true;
          if (top.kind === "positive") {
            for (const v of top.vars) validatedVars.delete(v);
          }
        }
      } else if (/^fi\b/.test(trimmed) && ifStack.length > 0) {
        const top = ifStack.pop();
        if (top) {
          if (top.kind === "negated" && top.sawExit) {
            for (const v of top.vars) validatedVars.add(v);
          } else if (top.kind === "positive" && !top.inElse) {
            for (const v of top.vars) validatedVars.delete(v);
          }
        }
      } else if (ifStack.length > 0 && failTerminator.test(trimmed)) {
        const top = ifStack.at(-1);
        if (top && !top.inElse) top.sawExit = true;
      }

      const caseStart = /^case\s+(.+?)\s+in\b(.*)$/.exec(trimmed);
      let lineToScan = trimmed;
      if (caseStart) {
        caseState = {
          vars: extractVars(caseStart[1] ?? ""),
          pinnedMatched: false,
          wildcardSeen: false,
          wildcardExits: false,
          inWildcard: false,
        };
        lineToScan = (caseStart[2] ?? "").trim();
      }
      if (caseState) {
        for (const patMatch of lineToScan.matchAll(
          /(?:^|;;)\s*([^)=\n][^)\n]*)\)/g,
        )) {
          const pat = (patMatch[1] ?? "").trim();
          const after = lineToScan.slice(
            (patMatch.index ?? 0) + patMatch[0].length,
          );
          const armBody = (after.split(/;;|\besac\b/)[0] ?? "").trim();
          if (pat === "*") {
            caseState.wildcardSeen = true;
            caseState.inWildcard = !after.includes(";;");
            if (failTerminator.test(armBody)) caseState.wildcardExits = true;
            for (const v of caseState.vars) validatedVars.delete(v);
          } else if (
            isPinnedBoundaryPattern(pat) &&
            !failTerminator.test(armBody)
          ) {
            caseState.pinnedMatched = true;
            caseState.inWildcard = false;
            for (const v of caseState.vars) validatedVars.add(v);
          }
        }
        if (
          caseState.inWildcard &&
          failTerminator.test(lineToScan.split(";;")[0] ?? "")
        ) {
          caseState.wildcardExits = true;
        }
        if (lineToScan.includes(";;")) caseState.inWildcard = false;
        if (/\besac\b/.test(lineToScan)) {
          if (
            caseState.pinnedMatched &&
            caseState.wildcardSeen &&
            caseState.wildcardExits
          ) {
            for (const v of caseState.vars) validatedVars.add(v);
          } else {
            for (const v of caseState.vars) validatedVars.delete(v);
          }
          caseState = null;
        }
      }

      const validation = lineValidationInfo(trimmed);
      if (validation.failFast) {
        for (const v of validation.vars) validatedVars.add(v);
      } else if (validation.isPositiveIf) {
        for (const v of validation.vars) validatedVars.add(v);
        ifStack.push({
          kind: "positive",
          vars: validation.vars,
          sawExit: false,
          inElse: false,
        });
      } else if (validation.isNegatedIf) {
        ifStack.push({
          kind: "negated",
          vars: validation.vars,
          sawExit: false,
          inElse: false,
        });
      }

      for (const stmt of splitShellStatements(trimmed)) {
        applyAssignment(stmt, validatedVars, bearerHeaderVars);
        if (!/\bcurl\b/.test(stmt)) continue;
        for (const seg of splitPipesOutsideQuotes(stmt)) {
          const curlAt = seg.search(/\bcurl\b/);
          if (curlAt === -1) continue;
          const cmd = seg.slice(curlAt);
          const tokens = shellTokens(cmd);
          const sendsBearer =
            /Authorization\s*:\s*Bearer\b/i.test(cmd) ||
            tokens.some((t) =>
              extractVars(t).some((v) => bearerHeaderVars.has(v)),
            );
          if (!sendsBearer) continue;
          const hasDisable = tokens.includes("--disable");
          const hasGloboff =
            tokens.includes("--globoff") ||
            tokens.some((t) => /^-[a-zA-Z]*g[a-zA-Z]*$/.test(t));
          /** @type {string[]} */
          const urls = [];
          for (let i = 1; i < tokens.length; i += 1) {
            const tok = tokens[i] ?? "";
            if (tok === "--url") {
              const next = tokens[i + 1];
              if (next) urls.push(next);
              i += 1;
            } else if (tok.startsWith("--url=")) {
              urls.push(tok.slice(6));
            } else if (curlValueFlags.has(tok)) {
              i += 1;
            } else if (tok.startsWith("-")) {
              continue;
            } else if (/^https?:\/\//i.test(tok) || tok.includes("$")) {
              urls.push(tok);
            }
          }
          const paramUrls = urls.filter(isParameterizedOrigin);
          if (paramUrls.length === 0) continue;
          const allPinned = paramUrls.every((u) => {
            const vars = originVars(u);
            return (
              vars.length > 0 &&
              vars.every(
                (v) =>
                  validatedVars.has(v) ||
                  validation.sameLineAndVars.includes(v),
              )
            );
          });
          if (hasDisable && hasGloboff && allPinned) continue;
          findings.push({
            rule: "ci-curl-unpinned-bearer",
            path,
            line,
            message:
              "curl sends Authorization: Bearer to a parameter-controlled URL without `--disable --globoff` and pinned HTTPS host boundary validation",
            text: cmd.slice(0, 120),
          });
        }
      }
    }
  }
  return findings;
}
