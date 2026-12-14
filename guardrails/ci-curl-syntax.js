// Syntax and host-boundary validation helpers for the `ci-curl-unpinned-bearer` guardrail.

const pinnedHttpsRegexPrefix =
  /^\^https:(?:\/|\\\/){2}([A-Za-z0-9_-]+(?:\\\.[A-Za-z0-9_-]+)+)(?::([0-9]{1,5}))?(.*)$/i;
const regexHostBoundary =
  /^(?:\\?\/|\$|\[(?=\/|\$|\\\/)[^\]*+?]*\]|\((?:\?:)?(?:\\?\/[^|*+?\]]*|\$)(?:\|(?:\\?\/[^|*+?\]]*|\$))*\))/;
const pinnedBoundaryUrl =
  /^https:\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?::([0-9]{1,5}))?(.*)$/i;

/** @param {string} portText */
function isValidPort(portText) {
  const port = Number(portText);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * Reject localhost, `.local`/`.internal` suffixes, userinfo, invalid ports, and IPv4/IPv6 addresses.
 *
 * @param {string} rawHost
 */
function isSafePublicHost(rawHost) {
  const lower = rawHost.toLowerCase();
  const portMatch = /:([0-9]+)$/.exec(lower);
  if (portMatch && !isValidPort(portMatch[1] ?? "")) return false;
  const host = portMatch ? lower.slice(0, portMatch.index) : lower;
  if (
    !host ||
    host.includes("@") ||
    host.includes("[") ||
    host.includes("]") ||
    host.includes(":")
  ) {
    return false;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  return !(
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain")
  );
}

/**
 * Require a safe public hostname that appears in the repository's configured `ciCurl.allowedHosts`.
 *
 * @param {string} rawHost
 * @param {readonly string[] | undefined} allowedHosts
 */
export function isApprovedHost(rawHost, allowedHosts) {
  const origin = rawHost.toLowerCase();
  if (!isSafePublicHost(origin) || !allowedHosts || allowedHosts.length === 0) {
    return false;
  }
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  return allowed.has(origin);
}

/**
 * Split a regex string on top-level `|` alternations (paren depth 0, outside `[...]`).
 * Returns `null` on unbalanced brackets or parentheses so checks fail closed.
 *
 * @param {string} pattern
 * @returns {string[] | null}
 */
function splitTopLevelRegexAlternations(pattern) {
  /** @type {string[]} */
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let inCharClass = false;
  let escaped = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] ?? "";
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") inCharClass = true;
    else if (ch === "(") parenDepth += 1;
    else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) return null;
    } else if (ch === "|" && parenDepth === 0) {
      parts.push(pattern.slice(start, i));
      start = i + 1;
    }
  }
  if (inCharClass || parenDepth !== 0) return null;
  parts.push(pattern.slice(start));
  return parts;
}

/**
 * Split a shell `case` pattern on unescaped `|` outside quotes.
 *
 * @param {string} pattern
 */
function splitShellAlternations(pattern) {
  /** @type {string[]} */
  const parts = [];
  let start = 0;
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < pattern.length) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < pattern.length) {
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "|") {
      parts.push(pattern.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(pattern.slice(start));
  return parts;
}

/** @param {string} segment */
export function shellTokens(segment) {
  /** @type {string[]} */
  const tokens = [];
  let current = "";
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[i + 1] ?? "";
        i += 1;
      } else if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (/\s/.test(ch)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
    } else if (ch === "\\" && i + 1 < segment.length) {
      current += segment[i + 1] ?? "";
      i += 1;
    } else current += ch;
  }
  if (current !== "") tokens.push(current);
  return tokens;
}

/**
 * Detect Jenkins/Groovy triple-quoted shell block boundaries (`'''` or `"""`) across lines.
 *
 * @param {string} line
 * @param {"'''" | '"""' | null} activeQuote
 * @returns {{ nextQuote: "'''" | '"""' | null; entered: boolean; exited: boolean }}
 */
export function scanTripleQuoteBoundaries(line, activeQuote) {
  let current = activeQuote;
  let entered = false;
  let exited = false;
  /** @type {string | null} */
  let singleOrDouble = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    if (current) {
      if (line.startsWith(current, i)) {
        current = null;
        exited = true;
        i += 2;
      }
      continue;
    }
    if (singleOrDouble) {
      if (ch === "\\" && singleOrDouble === '"' && i + 1 < line.length) i += 1;
      else if (ch === singleOrDouble) singleOrDouble = null;
      continue;
    }
    const three = line.slice(i, i + 3);
    if (three === "'''" || three === '"""') {
      current = /** @type {"'''" | '"""'} */ (three);
      entered = true;
      i += 2;
    } else if (ch === "'" || ch === '"') singleOrDouble = ch;
  }
  return { nextQuote: current, entered, exited };
}

/** @param {string} stmt */
export function splitPipesOutsideQuotes(stmt) {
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

/** @param {string} source @returns {{ line: number; text: string }[]} */
export function joinContinuations(source) {
  const rawLines = source.split("\n");
  /** @type {{ line: number; text: string }[]} */
  const logicalLines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const startLine = i + 1;
    let combined = rawLines[i] ?? "";
    while (/\\\s*$/.test(combined) && i + 1 < rawLines.length) {
      i += 1;
      combined =
        combined.replace(/\\\s*$/, " ") + (rawLines[i] ?? "").trimStart();
    }
    logicalLines.push({ line: startLine, text: combined });
  }
  return logicalLines;
}

/** @param {string} url */
export function isParameterizedOrigin(url) {
  const cleaned = url.replace(/^["']|["']$/g, "");
  return cleaned.startsWith("$") || /^https?:\/\/[^/]*\$/i.test(cleaned);
}

/** @param {string} text @returns {string[]} */
export function extractVars(text) {
  /** @type {Set<string>} */
  const vars = new Set();
  for (const m of text.matchAll(/\$\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}/g)) {
    if (m[1]) vars.add(m[1]);
  }
  for (const m of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_.]*)[^}]*\}/g)) {
    if (m[1]) vars.add(m[1]);
  }
  const withoutBraces = text
    .replace(/\$\{\{[^}]*\}\}/g, " ")
    .replace(/\$\{[^}]*\}/g, " ");
  for (const m of withoutBraces.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (m[1]) vars.add(m[1]);
  }
  return [...vars];
}

/** @param {string} operand @returns {string | null} */
function singleOperandVar(operand) {
  const cleaned = operand.trim().replace(/^["']|["']$/g, "");
  return (
    /^\$\{\{\s*([A-Za-z_][A-Za-z0-9_.]*)\s*\}\}$/.exec(cleaned)?.[1] ??
    /^\$\{([A-Za-z_][A-Za-z0-9_.]*)\}$/.exec(cleaned)?.[1] ??
    /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(cleaned)?.[1] ??
    null
  );
}

/** @param {string} url @returns {string[]} */
export function originVars(url) {
  const cleaned = url.replace(/^["']|["']$/g, "");
  let origin = cleaned;
  if (/^https?:\/\//i.test(cleaned)) {
    const schemeEnd = cleaned.indexOf("://") + 3;
    const sep = cleaned.slice(schemeEnd).search(/[/?#]/);
    origin = sep === -1 ? cleaned : cleaned.slice(0, schemeEnd + sep);
  } else {
    let depth = 0;
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (ch === "{") depth += 1;
      else if (ch === "}" && depth > 0) depth -= 1;
      else if ((ch === "/" || ch === "?" || ch === "#") && depth === 0) {
        origin = cleaned.slice(0, i);
        break;
      }
    }
  }
  const onlyVar = singleOperandVar(origin);
  return onlyVar ? [onlyVar] : [];
}

/**
 * Verify a regex host pattern anchors at `^https://`, escapes host dots (`\.`), approves every branch host,
 * and ends at a host boundary (`/`, `$`, `(/|$)`).
 *
 * @param {string} pattern
 * @param {readonly string[] | undefined} allowedHosts
 */
export function isPinnedRegexPattern(pattern, allowedHosts) {
  let cleaned = pattern.trim().replace(/^["']|["']$/g, "");
  if (cleaned.startsWith("/") && cleaned.endsWith("/") && cleaned.length > 2) {
    cleaned = cleaned.slice(1, -1).replace(/\\\//g, "/");
  }
  const branches = splitTopLevelRegexAlternations(cleaned);
  if (!branches || branches.length === 0) return false;
  return branches.every((branch) => {
    const match = pinnedHttpsRegexPrefix.exec(branch.trim());
    if (!match) return false;
    const host = (match[1] ?? "").replace(/\\\./g, ".");
    const origin = match[2] ? `${host}:${match[2]}` : host;
    return (
      isApprovedHost(origin, allowedHosts) &&
      regexHostBoundary.test(match[3] ?? "")
    );
  });
}

/**
 * Verify a prefix or `case` glob pattern names approved HTTPS hosts across all `|` alternatives with a valid boundary.
 *
 * @param {string} pattern
 * @param {{ requireSlash?: boolean; allowedHosts?: readonly string[] }} [opts]
 */
export function isPinnedBoundaryPattern(pattern, opts = {}) {
  const alts = splitShellAlternations(pattern);
  if (alts.length === 0) return false;
  return alts.every((rawAlt) => {
    if (/(?<!\\)\$/.test(rawAlt)) return false;
    const cleaned = rawAlt.replace(/["']/g, "").trim();
    const match = pinnedBoundaryUrl.exec(cleaned);
    const origin = match?.[1]
      ? `${match[1]}${match[2] ? `:${match[2]}` : ""}`
      : "";
    if (!match || !isApprovedHost(origin, opts.allowedHosts)) {
      return false;
    }
    const rest = match[3] ?? "";
    return opts.requireSlash
      ? rest.startsWith("/")
      : rest === "" || rest.startsWith("/");
  });
}

/**
 * @param {string} clause
 * @param {readonly string[] | undefined} allowedHosts
 * @returns {{ vars: string[]; negated: boolean } | null}
 */
function evalComparisonClause(clause, allowedHosts) {
  const trimmed = clause.trim();
  const regexOp = /^(.+?)\s*=~\s*(.+)$/.exec(trimmed);
  if (regexOp) {
    const v = singleOperandVar(regexOp[1] ?? "");
    return v && isPinnedRegexPattern(regexOp[2] ?? "", allowedHosts)
      ? { vars: [v], negated: false }
      : null;
  }
  const eqOp = /^(.+?)\s*(==|!=|=)\s*(.+)$/.exec(trimmed);
  if (!eqOp) return null;
  const lhsVar = singleOperandVar(eqOp[1] ?? "");
  const rhsVar = singleOperandVar(eqOp[3] ?? "");
  const negated = eqOp[2] === "!=";
  if (lhsVar && isPinnedBoundaryPattern(eqOp[3] ?? "", { allowedHosts })) {
    return { vars: [lhsVar], negated };
  }
  if (rhsVar && isPinnedBoundaryPattern(eqOp[1] ?? "", { allowedHosts })) {
    return { vars: [rhsVar], negated };
  }
  return null;
}

/**
 * @param {string} expr
 * @param {RegExp} opPattern
 * @returns {{ parts: string[]; ops: string[] }}
 */
function splitBooleanClauses(expr, opPattern) {
  /** @type {string[]} */
  const parts = [];
  /** @type {string[]} */
  const ops = [];
  let start = 0;
  /** @type {string | null} */
  let quote = null;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < expr.length) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    const match = opPattern.exec(expr.slice(i));
    if (match) {
      parts.push(expr.slice(start, i));
      ops.push(match[1] ?? "");
      i += match[0].length - 1;
      start = i + 1;
    }
  }
  parts.push(expr.slice(start));
  return { parts, ops };
}

/**
 * @param {({ vars: string[]; negated: boolean } | null)[]} results
 * @param {boolean} expectedNegated
 */
function intersectClauseVars(results, expectedNegated) {
  /** @type {string[] | null} */
  let common = null;
  for (const r of results) {
    if (!r || r.negated !== expectedNegated) return null;
    common =
      common === null ? [...r.vars] : common.filter((v) => r.vars.includes(v));
  }
  return common && common.length > 0
    ? { vars: common, hasNegation: expectedNegated }
    : null;
}

/**
 * @param {({ vars: string[]; negated: boolean } | null)[]} results
 * @param {string[]} ops
 * @param {string[]} [orOps]
 * @param {string[]} [andOps]
 * @returns {{ vars: string[]; hasNegation: boolean } | null}
 */
export function combineClauseResults(
  results,
  ops,
  orOps = ["||"],
  andOps = ["&&"],
) {
  if (results.length === 0) return null;
  if (results.length === 1) {
    const only = results[0];
    return only ? { vars: only.vars, hasNegation: only.negated } : null;
  }
  const hasOr = ops.some((o) => orOps.includes(o));
  const hasAnd = ops.some((o) => andOps.includes(o));
  if (hasOr && hasAnd) return null;
  if (hasOr) return intersectClauseVars(results, false);
  if (results.some((r) => r?.negated))
    return intersectClauseVars(results, true);
  /** @type {Set<string>} */
  const union = new Set();
  for (const r of results) {
    if (r) for (const v of r.vars) union.add(v);
  }
  return union.size > 0 ? { vars: [...union], hasNegation: false } : null;
}

/**
 * Evaluate a `[ ... ]` or `[[ ... ]]` expression, associating each host check with its operand variable only.
 *
 * @param {string} expr
 * @param {readonly string[] | undefined} allowedHosts
 */
export function evaluateBracketExpr(expr, allowedHosts) {
  const { parts, ops } = splitBooleanClauses(expr, /^\s+(&&|\|\||-a|-o)\s+/);
  return combineClauseResults(
    parts.map((c) => evalComparisonClause(c, allowedHosts)),
    ops,
    ["||", "-o"],
    ["&&", "-a"],
  );
}
