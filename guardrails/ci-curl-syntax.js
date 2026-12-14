// Syntax and host-boundary validation helpers for the `ci-curl-unpinned-bearer` guardrail.

const pinnedHttpsRegexPrefix =
  /^\^https:(?:\/|\\\/){2}(?:localhost|127\\?\.0\\?\.0\\?\.1|[A-Za-z0-9\\_-]+(?:\.[A-Za-z0-9\\_-]+)+)(?::(?:[0-9]+|\\d\+|\[0-9\]\+))?(.*)$/i;
const regexHostBoundary =
  /^(?:\\?\/|\$|\[(?=\/|\$|\\\/)[^\]]*\]|\((?:\?:)?(?:\\?\/|\$)(?:\|[^)]*)?\))/;

const pinnedBoundaryUrl =
  /^https:\/\/(?:localhost|127\.0\.0\.1|[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)(?::[0-9]+)?(.*)$/i;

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
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
    } else if (ch === "\\" && i + 1 < segment.length) {
      current += segment[i + 1] ?? "";
      i += 1;
    } else {
      current += ch;
    }
  }
  if (current !== "") tokens.push(current);
  return tokens;
}

/** @param {string} url */
export function isParameterizedOrigin(url) {
  const cleaned = url.replace(/^["']|["']$/g, "");
  if (cleaned.startsWith("$")) return true;
  return /^https?:\/\/[^/]*\$/i.test(cleaned);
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

/** @param {string} url @returns {string[]} */
export function originVars(url) {
  const cleaned = url.replace(/^["']|["']$/g, "");
  let origin = cleaned;
  if (/^https?:\/\//i.test(cleaned)) {
    const schemeEnd = cleaned.indexOf("://") + 3;
    const slash = cleaned.indexOf("/", schemeEnd);
    origin = slash === -1 ? cleaned : cleaned.slice(0, slash);
  } else {
    let depth = 0;
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (ch === "{") depth += 1;
      else if (ch === "}" && depth > 0) depth -= 1;
      else if (ch === "/" && depth === 0) {
        origin = cleaned.slice(0, i);
        break;
      }
    }
  }
  return extractVars(origin);
}

/**
 * Verify a regex host pattern anchors at `^https://` and ends at a host boundary (`/`, `$`, `(/|$)`).
 *
 * @param {string} pattern
 */
export function isPinnedRegexPattern(pattern) {
  let cleaned = pattern.trim().replace(/^["']|["']$/g, "");
  if (cleaned.startsWith("/") && cleaned.endsWith("/") && cleaned.length > 2) {
    cleaned = cleaned.slice(1, -1).replace(/\\\//g, "/");
  }
  const match = pinnedHttpsRegexPrefix.exec(cleaned);
  return Boolean(match && regexHostBoundary.test(match[1] ?? ""));
}

/**
 * Verify a prefix or glob pattern names a literal HTTPS host with a valid boundary.
 *
 * @param {string} pattern
 * @param {{ requireSlash?: boolean }} [opts]
 */
export function isPinnedBoundaryPattern(pattern, opts = {}) {
  if (/(?<!\\)\$/.test(pattern)) return false;
  const cleaned = pattern.replace(/["']/g, "").trim();
  const match = pinnedBoundaryUrl.exec(cleaned);
  if (!match) return false;
  const rest = match[1] ?? "";
  if (opts.requireSlash) return rest.startsWith("/");
  return rest === "" || rest.startsWith("/");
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

/**
 * Evaluate a single binary comparison inside `[[ ... ]]`, `[ ... ]`, or `test ...`.
 *
 * @param {string} clause
 * @returns {{ vars: string[]; negated: boolean } | null}
 */
function evalComparisonClause(clause) {
  const trimmed = clause.trim();
  const regexOp = /^(.+?)\s*=~\s*(.+)$/.exec(trimmed);
  if (regexOp) {
    const v = singleOperandVar(regexOp[1] ?? "");
    if (v && isPinnedRegexPattern(regexOp[2] ?? "")) {
      return { vars: [v], negated: false };
    }
    return null;
  }
  const eqOp = /^(.+?)\s*(==|!=|=)\s*(.+)$/.exec(trimmed);
  if (!eqOp) return null;
  const lhs = eqOp[1] ?? "";
  const op = eqOp[2] ?? "";
  const rhs = eqOp[3] ?? "";
  const lhsVar = singleOperandVar(lhs);
  const rhsVar = singleOperandVar(rhs);
  const negated = op === "!=";
  if (lhsVar && isPinnedBoundaryPattern(rhs)) {
    return { vars: [lhsVar], negated };
  }
  if (rhsVar && isPinnedBoundaryPattern(lhs)) {
    return { vars: [rhsVar], negated };
  }
  return null;
}

/**
 * Split a shell expression outside quotes and brackets cleanly into `[tokens, operators]`.
 *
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
    const slice = expr.slice(i);
    const match = opPattern.exec(slice);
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
 * Intersect clause variables across branches that all match the expected polarity.
 *
 * @param {({ vars: string[]; negated: boolean } | null)[]} results
 * @param {boolean} expectedNegated
 * @returns {{ vars: string[]; hasNegation: boolean } | null}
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
 * Evaluate a full `[ ... ]` or `[[ ... ]]` expression, associating each host check with its operand variable only.
 *
 * @param {string} expr
 * @returns {{ vars: string[]; hasNegation: boolean } | null}
 */
export function evaluateBracketExpr(expr) {
  const { parts, ops } = splitBooleanClauses(expr, /^\s+(&&|\|\||-a|-o)\s+/);
  const results = parts.map(evalComparisonClause);
  if (parts.length === 1) {
    const only = results[0];
    return only ? { vars: only.vars, hasNegation: only.negated } : null;
  }
  const hasOr = ops.some((o) => o === "||" || o === "-o");
  const hasAnd = ops.some((o) => o === "&&" || o === "-a");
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
 * Split one logical shell line into top-level segments separated by `;`, `&&`, `||`, or triple quotes,
 * preserving quotes and `[[ ... ]]` regex brackets intact.
 *
 * @param {string} line
 * @returns {string[]}
 */
export function splitShellStatements(line) {
  /** @type {string[]} */
  const out = [];
  let start = 0;
  /** @type {string | null} */
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    const two = line.slice(i, i + 2);
    const three = line.slice(i, i + 3);
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < line.length) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (three === "'''" || three === '"""') {
      out.push(line.slice(start, i));
      i += 2;
      start = i + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (two === "[[") {
      bracketDepth += 1;
      i += 1;
    } else if (two === "]]" && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
    } else if (bracketDepth === 0 && (two === "&&" || two === "||")) {
      out.push(line.slice(start, i));
      i += 1;
      start = i + 1;
    } else if (bracketDepth === 0 && ch === ";") {
      out.push(line.slice(start, i));
      start = i + 1;
    }
  }
  out.push(line.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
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
