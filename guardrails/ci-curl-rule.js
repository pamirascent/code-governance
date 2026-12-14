// CI curl rule: require `--disable --globoff` and per-variable pinned HTTPS boundary validation on bearer curl URLs.
import {
  combineClauseResults,
  evaluateBracketExpr,
  expandShellVars,
  extractVars,
  isParameterizedOrigin,
  isPinnedBoundaryPattern,
  isPinnedRegexPattern,
  joinContinuations,
  nonEchoTerminates,
  originVars,
  shellTokens,
  splitPipesOutsideQuotes,
  splitShellStatements,
  splitTopLevelBooleans,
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
const emptyValidation = {
  vars: /** @type {string[]} */ ([]),
  failFast: false,
  sameLineAndVars: /** @type {string[]} */ ([]),
  isNegatedIf: false,
  isPositiveIf: false,
};

/**
 * Evaluate a single condition part (no top-level `&&`/`||`).
 *
 * @param {string} part
 * @returns {{ vars: string[]; negated: boolean } | null}
 */
function evalSingleConditionPart(part) {
  const trimmed = part.trim();
  const leadingNeg = /^\s*!\s+/.test(trimmed);

  const bracketMatch =
    /^(?:!\s+)?\[\[(.+?)\]\]$/.exec(trimmed) ??
    /^(?:!\s+)?\[([^[\]]+?)\]$/.exec(trimmed) ??
    /^(?:!\s+)?test\s+(.+)$/.exec(trimmed);
  if (bracketMatch) {
    const res = evaluateBracketExpr(bracketMatch[1] ?? "");
    if (!res) return null;
    const negated = leadingNeg !== res.hasNegation;
    return { vars: res.vars, negated };
  }

  if (/\bgrep\b/.test(trimmed)) {
    const pipeMatch = /^(.+?)\|\s*grep\b(.*)$/.exec(trimmed);
    const producer = pipeMatch ? (pipeMatch[1] ?? "") : "";
    const grepRest = (pipeMatch ? pipeMatch[2] : trimmed) ?? "";
    const hereMatch = /<<<\s*(.+)$/.exec(grepRest);
    const inputSource = hereMatch ? (hereMatch[1] ?? "") : producer;
    const grepTokens = shellTokens(grepRest);
    const inputVars = extractVars(inputSource);
    if (
      grepTokens.some(isPinnedRegexPattern) &&
      inputVars.length === 1 &&
      inputVars[0]
    ) {
      return { vars: [inputVars[0]], negated: leadingNeg };
    }
  }

  const swFn = /\bstartsWith\(\s*([^,()]+?)\s*,\s*["']([^"']+)["']/.exec(
    trimmed,
  );
  if (swFn && isPinnedBoundaryPattern(swFn[2] ?? "", { requireSlash: true })) {
    const arg = (swFn[1] ?? "").trim();
    const ident = /^!?([A-Za-z_][A-Za-z0-9_.]*)$/.exec(arg)?.[1];
    const exprVars = extractVars(arg);
    const v = ident ?? (exprVars.length === 1 ? exprVars[0] : undefined);
    if (v) return { vars: [v], negated: leadingNeg || arg.startsWith("!") };
  }

  const swMethod =
    /(!?[A-Za-z_][A-Za-z0-9_.]*)\s*\??\.\s*startsWith\(\s*["']([^"']+)["']/.exec(
      trimmed,
    );
  if (
    swMethod &&
    swMethod[1] &&
    isPinnedBoundaryPattern(swMethod[2] ?? "", { requireSlash: true })
  ) {
    const raw = swMethod[1];
    return {
      vars: [raw.replace(/^!/, "")],
      negated: leadingNeg || raw.startsWith("!"),
    };
  }

  const groovyRegex = /([A-Za-z_][A-Za-z0-9_.]*)\s*==~\s*([^\s)]+)/.exec(
    trimmed,
  );
  if (
    groovyRegex &&
    groovyRegex[1] &&
    isPinnedRegexPattern(groovyRegex[2] ?? "")
  ) {
    return { vars: [groovyRegex[1]], negated: leadingNeg };
  }
  return null;
}

const curlValueFlags = new Set(
  "-H --header -o --output -d --data --data-raw --data-binary --data-urlencode -F --form -X --request --proto --proto-redir --max-time -m --connect-timeout --retry --retry-delay --retry-max-time -w --write-out -u --user -A --user-agent -b --cookie -c --cookie-jar --resolve --cacert --cert --key --config -K -e --referer -T --upload-file --connect-to -x --proxy".split(
    " ",
  ),
);

/** @param {string[]} tokens */
function hasHardenedCurlFlags(tokens) {
  const hasProto = (/** @type {string} */ flag) =>
    tokens.some(
      (t, i) =>
        new RegExp(`^${flag}==https$`, "i").test(t) ||
        (t === flag && /^=https$/i.test(tokens[i + 1] ?? "")),
    );
  const badRedir = tokens.some(
    (t, i) =>
      (t.startsWith("--proto-redir=") && !/^--proto-redir==https$/i.test(t)) ||
      (t === "--proto-redir" && !/^=https$/i.test(tokens[i + 1] ?? "")),
  );
  return (
    tokens.includes("--disable") &&
    (tokens.includes("--globoff") ||
      tokens.some((t) => /^-[a-zA-Z]*g[a-zA-Z]*$/.test(t))) &&
    hasProto("--proto") &&
    !badRedir &&
    !tokens.includes("--location-trusted")
  );
}

/** @param {string[]} tokens */
function extractCurlUrls(tokens) {
  /** @type {string[]} */
  const urls = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    if (tok === "--url") {
      if (tokens[i + 1]) urls.push(tokens[i + 1] ?? "");
      i += 1;
    } else if (tok.startsWith("--url=")) urls.push(tok.slice(6));
    else if (curlValueFlags.has(tok)) i += 1;
    else if (
      !tok.startsWith("-") &&
      (/^https?:\/\//i.test(tok) || tok.includes("$"))
    ) {
      urls.push(tok);
    }
  }
  return urls;
}

/** @param {string[]} parts @param {string[]} ops */
function combineConditionChain(parts, ops) {
  return combineClauseResults(parts.map(evalSingleConditionPart), ops);
}

/**
 * Extract variables validated by genuine comparison/pattern/regex checks on one logical line.
 *
 * @param {string} trimmed
 */
function lineValidationInfo(trimmed) {
  const isIfHeader = /^(?:if|elif)\b/.test(trimmed);
  if (isIfHeader) {
    const raw = trimmed.replace(/^(?:if|elif)\s+/, "");
    const thenMatch = /^(.*?)(?:;\s*|\s+)then\b(.*)$/.exec(raw);
    const condExpr = (thenMatch ? (thenMatch[1] ?? "") : raw).trim();
    const thenTail = thenMatch ? (thenMatch[2] ?? "") : "";
    const { parts, ops } = splitTopLevelBooleans(condExpr);
    const cond = combineConditionChain(parts, ops);
    if (!cond || cond.vars.length === 0) return emptyValidation;

    const hasFi = /\bfi\b/.test(thenTail);
    const elseMatch = /^(.*?)\belse\b(.*)$/.exec(thenTail);
    const thenBody = (elseMatch ? (elseMatch[1] ?? "") : thenTail).replace(
      /\bfi\b.*$/,
      "",
    );
    const elseBody = elseMatch
      ? (elseMatch[2] ?? "").replace(/\bfi\b.*$/, "")
      : "";

    if (hasFi) {
      const failFast = cond.hasNegation
        ? nonEchoTerminates(thenBody)
        : Boolean(elseMatch && nonEchoTerminates(elseBody));
      return { ...emptyValidation, vars: cond.vars, failFast };
    }
    return {
      vars: cond.vars,
      failFast: false,
      sameLineAndVars: [],
      isNegatedIf: cond.hasNegation,
      isPositiveIf: !cond.hasNegation && !elseMatch,
    };
  }

  const { parts, ops } = splitTopLevelBooleans(trimmed);
  let hasOrExit = false;
  let hasAndCmd = false;
  while (ops.length > 0) {
    const lastOp = ops.at(-1);
    const lastPart = parts.at(-1) ?? "";
    if (lastOp === "||" && nonEchoTerminates(lastPart)) {
      hasOrExit = true;
      parts.pop();
      ops.pop();
    } else if (lastOp === "&&" && /\bcurl\b/.test(lastPart)) {
      hasAndCmd = true;
      parts.pop();
      ops.pop();
    } else {
      break;
    }
  }
  const cond = combineConditionChain(parts, ops);
  if (!cond || cond.vars.length === 0) return emptyValidation;
  return {
    vars: cond.vars,
    failFast: hasOrExit && !cond.hasNegation,
    sameLineAndVars: hasAndCmd && !cond.hasNegation ? cond.vars : [],
    isNegatedIf: false,
    isPositiveIf: false,
  };
}

/**
 * Update assignment tracking (`stringVars`, `bearerHeaderVars`, and origin-preserving `validatedVars`).
 *
 * @param {string} stmt
 * @param {Set<string>} validatedVars
 * @param {Set<string>} bearerHeaderVars
 * @param {Map<string, string>} stringVars
 */
function applyAssignment(stmt, validatedVars, bearerHeaderVars, stringVars) {
  const assign =
    /^(?:(?:export|local|readonly|declare(?:\s+-[a-zA-Z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=([^=].*|$)/.exec(
      stmt,
    );
  if (!assign || stmt.startsWith("[[") || stmt.startsWith("[")) return;
  const lhs = assign[1] ?? "";
  const rhs = (assign[2] ?? "").trim();
  const rhsClean = rhs.replace(/^["']|["']$/g, "");
  const resolved = /\$\(|`/.test(rhsClean)
    ? ""
    : expandShellVars(rhsClean, stringVars);

  if (resolved) stringVars.set(lhs, resolved.slice(0, 256));
  else stringVars.delete(lhs);

  if (
    /Authorization\s*:\s*Bearer\b/i.test(rhs) ||
    /Authorization\s*:\s*Bearer\b/i.test(resolved) ||
    extractVars(rhs).some((v) => bearerHeaderVars.has(v))
  ) {
    bearerHeaderVars.add(lhs);
  } else {
    bearerHeaderVars.delete(lhs);
  }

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
    if (!/\bcurl\b/.test(source) || !/(?:Authorization|Bearer)/i.test(source)) {
      continue;
    }
    const isYaml = /\.ya?ml$/i.test(path);
    /** @type {Set<string>} */
    const validatedVars = new Set();
    /** @type {Set<string>} */
    const bearerHeaderVars = new Set();
    /** @type {Map<string, string>} */
    const stringVars = new Map();
    /** @type {{ vars: string[]; pinnedMatched: boolean; wildcardSeen: boolean; wildcardExits: boolean; inWildcard: boolean } | null} */
    let caseState = null;
    /** @type {{ kind: "positive" | "negated"; vars: string[]; sawExit: boolean; sawElseExit: boolean; inElse: boolean }[]} */
    const ifStack = [];

    /** @param {boolean} keepWorkflowVars */
    const resetScope = (keepWorkflowVars) => {
      if (keepWorkflowVars) {
        for (const v of [...validatedVars])
          if (!v.includes(".")) validatedVars.delete(v);
      } else validatedVars.clear();
      bearerHeaderVars.clear();
      stringVars.clear();
      caseState = null;
      ifStack.length = 0;
    };

    for (const { line, text } of joinContinuations(source)) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed)) continue;

      if (
        (isYaml &&
          (/^\s*jobs\s*:/.test(text) ||
            /^\s{2}[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(text))) ||
        /^(?:function\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*\s*\(\s*\)\s*\{|def\s+[A-Za-z_]|stage\s*\()/.test(
          trimmed,
        )
      ) {
        resetScope(false);
      } else if (isYaml && /^\s*-\s+(?:name|uses|run)\s*:/.test(text)) {
        resetScope(true);
      }

      if (/^else\b/.test(trimmed) && ifStack.length > 0) {
        const top = ifStack.at(-1);
        if (top) {
          top.inElse = true;
          if (top.kind === "positive") {
            for (const v of top.vars) validatedVars.delete(v);
          }
          if (nonEchoTerminates(trimmed.replace(/^else\b/, ""))) {
            top.sawElseExit = true;
          }
        }
      } else if (/^fi\b/.test(trimmed) && ifStack.length > 0) {
        const top = ifStack.pop();
        if (top) {
          if (top.kind === "negated" && top.sawExit) {
            for (const v of top.vars) validatedVars.add(v);
          } else if (top.kind === "positive" && top.inElse && top.sawElseExit) {
            for (const v of top.vars) validatedVars.add(v);
          } else if (top.kind === "positive") {
            for (const v of top.vars) validatedVars.delete(v);
          }
        }
      } else if (ifStack.length > 0 && nonEchoTerminates(trimmed)) {
        const top = ifStack.at(-1);
        if (top) {
          if (top.inElse) top.sawElseExit = true;
          else top.sawExit = true;
        }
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
            if (nonEchoTerminates(armBody)) caseState.wildcardExits = true;
            for (const v of caseState.vars) validatedVars.delete(v);
          } else if (
            isPinnedBoundaryPattern(pat) &&
            !nonEchoTerminates(armBody)
          ) {
            caseState.pinnedMatched = true;
            caseState.inWildcard = false;
            for (const v of caseState.vars) validatedVars.add(v);
          }
        }
        if (
          caseState.inWildcard &&
          nonEchoTerminates(lineToScan.split(";;")[0] ?? "")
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
      } else if (validation.isPositiveIf || validation.isNegatedIf) {
        if (validation.isPositiveIf) {
          for (const v of validation.vars) validatedVars.add(v);
        }
        ifStack.push({
          kind: validation.isPositiveIf ? "positive" : "negated",
          vars: validation.vars,
          sawExit: false,
          sawElseExit: false,
          inElse: false,
        });
      }

      for (const stmt of splitShellStatements(trimmed)) {
        applyAssignment(stmt, validatedVars, bearerHeaderVars, stringVars);
        if (!/\bcurl\b/.test(stmt)) continue;
        for (const seg of splitPipesOutsideQuotes(stmt)) {
          const curlAt = seg.search(/\bcurl\b/);
          if (curlAt === -1) continue;
          const cmd = seg.slice(curlAt);
          const expandedCmd = expandShellVars(cmd, stringVars);
          const tokens = shellTokens(cmd);
          const sendsBearer =
            /Authorization\s*:\s*Bearer\b/i.test(cmd) ||
            /Authorization\s*:\s*Bearer\b/i.test(expandedCmd) ||
            tokens.some((t) =>
              extractVars(t).some((v) => bearerHeaderVars.has(v)),
            );
          if (!sendsBearer) continue;
          const paramUrls = extractCurlUrls(tokens).filter(
            isParameterizedOrigin,
          );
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
          if (hasHardenedCurlFlags(tokens) && allPinned) continue;
          findings.push({
            rule: "ci-curl-unpinned-bearer",
            path,
            line,
            severity: "warning",
            message:
              "curl sends Authorization: Bearer to a parameter-controlled URL without `--disable --globoff --proto '=https'` and pinned HTTPS host boundary validation",
            text: cmd.slice(0, 120),
          });
        }
      }
    }
  }
  return findings;
}
