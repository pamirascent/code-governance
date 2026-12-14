// Syntax and host-boundary validation helpers for the `ci-curl-unpinned-bearer` guardrail.

const pinnedHttpsRegexPrefix =
  /^\^https:(?:\/|\\\/){2}(?:localhost|127\\?\.0\\?\.0\\?\.1|[A-Za-z0-9\\_-]+(?:\.[A-Za-z0-9\\_-]+)+)(?::(?:[0-9]+|\\d\+|\[0-9\]\+))?(.*)$/i;
const regexHostBoundary =
  /^(?:\\?\/|\$|\[(?=\/|\$|\\\/)[^\]*+?]*\]|\((?:\?:)?(?:\\?\/[^|*+?\]]*|\$)(?:\|(?:\\?\/[^|*+?\]]*|\$))*\))/;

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
    const rest = cleaned.slice(schemeEnd);
    const sep = rest.search(/[/?#]/);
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
 * Verify a regex host pattern anchors at `^https://` and ends at a host boundary (`/`, `$`, `(/|$)`).
 *
 * @param {string} pattern
 */
export function isPinnedRegexPattern(pattern) {
  let cleaned = pattern.trim().replace(/^["']|["']$/g, "");
  if (cleaned.startsWith("/") && cleaned.endsWith("/") && cleaned.length > 2) {
    cleaned = cleaned.slice(1, -1).replace(/\\\//g, "/");
  }
  const branches = splitTopLevelRegexAlternations(cleaned);
  if (!branches || branches.length === 0) return false;
  return branches.every((branch) => {
    const match = pinnedHttpsRegexPrefix.exec(branch.trim());
    return Boolean(match && regexHostBoundary.test(match[1] ?? ""));
  });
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
 * Combine per-clause validation results using the chain's boolean combinators.
 *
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
 * Evaluate a full `[ ... ]` or `[[ ... ]]` expression, associating each host check with its operand variable only.
 *
 * @param {string} expr
 * @returns {{ vars: string[]; hasNegation: boolean } | null}
 */
export function evaluateBracketExpr(expr) {
  const { parts, ops } = splitBooleanClauses(expr, /^\s+(&&|\|\||-a|-o)\s+/);
  return combineClauseResults(
    parts.map(evalComparisonClause),
    ops,
    ["||", "-o"],
    ["&&", "-a"],
  );
}

/**
 * Scan a shell line outside quotes and `[[ ... ]]` brackets, splitting on top-level `&&`/`||`
 * (and optionally `;` / triple quotes).
 *
 * @param {string} line
 * @param {boolean} statementMode
 * @returns {{ parts: string[]; ops: string[] }}
 */
function scanTopLevelShell(line, statementMode) {
  /** @type {string[]} */
  const parts = [];
  /** @type {string[]} */
  const ops = [];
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
    if (statementMode && (three === "'''" || three === '"""')) {
      parts.push(line.slice(start, i));
      ops.push(three);
      i += 2;
      start = i + 1;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (two === "[[") {
      bracketDepth += 1;
      i += 1;
    } else if (two === "]]" && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
    } else if (bracketDepth === 0 && (two === "&&" || two === "||")) {
      parts.push(line.slice(start, i));
      ops.push(two);
      i += 1;
      start = i + 1;
    } else if (statementMode && bracketDepth === 0 && ch === ";") {
      parts.push(line.slice(start, i));
      ops.push(";");
      start = i + 1;
    }
  }
  parts.push(line.slice(start));
  return { parts, ops };
}

/**
 * Split one logical shell line into top-level segments separated by `;`, `&&`, `||`, or triple quotes.
 *
 * @param {string} line
 * @returns {string[]}
 */
export function splitShellStatements(line) {
  return scanTopLevelShell(line, true)
    .parts.map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Split one shell condition line at top-level `&&` / `||` outside quotes and `[[ ... ]]` brackets.
 *
 * @param {string} expr
 * @returns {{ parts: string[]; ops: string[] }}
 */
export function splitTopLevelBooleans(expr) {
  const { parts, ops } = scanTopLevelShell(expr, false);
  return { parts: parts.map((s) => s.trim()), ops };
}

/**
 * Expand tracked shell string variables (single pass) for indirect header detection.
 *
 * @param {string} text
 * @param {Map<string, string>} stringVars
 */
export function expandShellVars(text, stringVars) {
  if (stringVars.size === 0 || !text.includes("$")) return text;
  return text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (full, braced, bare) => {
      const name = braced ?? bare ?? "";
      return stringVars.get(name) ?? full;
    },
  );
}

const failTerminator = /\b(?:exit|return|die|err(?:or)?|abort|fail)\b/i;

/** @param {string} snippet */
export function nonEchoTerminates(snippet) {
  return splitShellStatements(snippet).some((stmt) => {
    const clean = stmt.replace(/^\s*(?:fi|;;)\s*/, "").trim();
    return Boolean(
      clean &&
      !/^(?:echo|printf|logger|:)\b/i.test(clean) &&
      failTerminator.test(clean),
    );
  });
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
