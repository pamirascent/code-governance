// Shell scanning, variable fixpoint propagation, and function/credential scope tracking for `ci-curl-unpinned-bearer`.
import {
  evaluateBracketExpr,
  extractVars,
  isPinnedBoundaryPattern,
  isPinnedRegexPattern,
  shellTokens,
} from "./ci-curl-syntax.js";

const failTerminator = /\b(?:exit|return|die|err(?:or)?|abort|fail)\b/i;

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
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (two === "[[") {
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

/** @param {string} line */
export function splitShellStatements(line) {
  return scanTopLevelShell(line, true)
    .parts.map((s) => s.trim())
    .filter(Boolean);
}

/** @param {string} expr */
export function splitTopLevelBooleans(expr) {
  const { parts, ops } = scanTopLevelShell(expr, false);
  return { parts: parts.map((s) => s.trim()), ops };
}

/** @param {string} text @param {Map<string, string>} stringVars */
function expandShellVars(text, stringVars) {
  if (stringVars.size === 0 || !text.includes("$")) return text;
  return text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (full, braced, bare) => {
      const name = braced ?? bare ?? "";
      return stringVars.get(name) ?? full;
    },
  );
}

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

/**
 * Count block `{` and `}` outside quotes, `[[ ... ]]`, and `${...}`/`${{...}}` parameter expansions.
 *
 * @param {string} line
 */
export function countBlockBraces(line) {
  let opens = 0;
  let closes = 0;
  /** @type {string | null} */
  let quote = null;
  let bracketDepth = 0;
  let paramDepth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    const two = line.slice(i, i + 2);
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < line.length) i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (two === "[[") {
      bracketDepth += 1;
      i += 1;
    } else if (two === "]]" && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
    } else if (bracketDepth === 0 && two === "${") {
      paramDepth += 1;
      i += 1;
    } else if (bracketDepth === 0 && ch === "{") {
      if (paramDepth > 0) paramDepth += 1;
      else opens += 1;
    } else if (bracketDepth === 0 && ch === "}") {
      if (paramDepth > 0) paramDepth -= 1;
      else closes += 1;
    }
  }
  return { opens, closes, delta: opens - closes };
}

/**
 * Recompute `stringVars` and `bearerHeaderVars` to a fixed point across `rawAssignments`
 * so out-of-order definitions (`HEADER="$A $B"; A="Authorization:"; B="Bearer"`) propagate.
 *
 * @param {Map<string, string>} rawAssignments
 * @param {Map<string, string>} stringVars
 * @param {Set<string>} bearerHeaderVars
 */
export function propagateHeaderFixpoint(
  rawAssignments,
  stringVars,
  bearerHeaderVars,
) {
  stringVars.clear();
  bearerHeaderVars.clear();
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (const [lhs, raw] of rawAssignments) {
      const resolved = expandShellVars(raw, stringVars).slice(0, 256);
      if (resolved && stringVars.get(lhs) !== resolved) {
        stringVars.set(lhs, resolved);
        changed = true;
      }
      if (
        !bearerHeaderVars.has(lhs) &&
        (/Authorization\s*:\s*Bearer\b/i.test(raw) ||
          /Authorization\s*:\s*Bearer\b/i.test(resolved) ||
          extractVars(raw).some((v) => bearerHeaderVars.has(v)))
      ) {
        bearerHeaderVars.add(lhs);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

/**
 * Extract credential-bound variable names from Jenkins `withCredentials([... variable: 'VAR'])` blocks.
 *
 * @param {string} line
 */
export function extractWithCredentialsVars(line) {
  if (!/\bwithCredentials\b|\bstring\s*\(/.test(line)) return [];
  /** @type {string[]} */
  const vars = [];
  for (const m of line.matchAll(
    /\bvariable\s*:\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g,
  )) {
    if (m[1]) vars.push(m[1]);
  }
  return vars;
}

/**
 * Track strict URL guard assertions on credential-bound env variables (`https:`, no userinfo/IP/localhost, path check).
 *
 * @param {string} line
 * @param {Set<string>} credentialVars
 * @param {Map<string, { https: boolean; noUnsafe: boolean; path: boolean }>} credChecks
 * @param {Set<string>} validatedVars
 */
export function recordCredentialUrlGuards(
  line,
  credentialVars,
  credChecks,
  validatedVars,
) {
  if (credentialVars.size === 0) return;
  const lineVars = new Set(extractVars(line));
  for (const m of line.matchAll(
    /\b(?:process\.)?env\.([A-Za-z_][A-Za-z0-9_]*)\b/g,
  )) {
    if (m[1]) lineVars.add(m[1]);
  }
  for (const v of lineVars) {
    if (!credentialVars.has(v)) continue;
    const state = credChecks.get(v) ?? {
      https: false,
      noUnsafe: false,
      path: false,
    };
    if (/protocol\s*(?:===?|!==?)\s*["']https:?["']|\^https:\/\//i.test(line)) {
      state.https = true;
    }
    if (
      /localhost|127\.0\.0\.1|username|password|@/.test(line) &&
      /(?:!==?|!~|\bthrow\b|\bexit\b|\berror\b)/.test(line)
    ) {
      state.noUnsafe = true;
    }
    if (/pathname|\/\^?https?:[^/]+\/[^\s"']|\(\?:\/|\\\/\)/.test(line)) {
      state.path = true;
    }
    credChecks.set(v, state);
    if (state.https && state.noUnsafe && state.path) validatedVars.add(v);
  }
}

const curlValueFlags = new Set(
  "-H --header -o --output -d --data --data-raw --data-binary --data-urlencode -F --form -X --request --proto --proto-redir --max-time -m --connect-timeout --retry --retry-delay --retry-max-time -w --write-out -u --user -A --user-agent -b --cookie -c --cookie-jar --resolve --cacert --cert --key --config -K -e --referer -T --upload-file --connect-to -x --proxy".split(
    " ",
  ),
);

/**
 * Evaluate a single condition part (no top-level `&&`/`||`).
 *
 * @param {string} part
 * @param {readonly string[] | undefined} allowedHosts
 * @returns {{ vars: string[]; negated: boolean } | null}
 */
export function evalSingleConditionPart(part, allowedHosts) {
  const trimmed = part.trim();
  const leadingNeg = /^\s*!\s+/.test(trimmed);

  const bracketMatch =
    /^(?:!\s+)?\[\[(.+?)\]\]$/.exec(trimmed) ??
    /^(?:!\s+)?\[([^[\]]+?)\]$/.exec(trimmed) ??
    /^(?:!\s+)?test\s+(.+)$/.exec(trimmed);
  if (bracketMatch) {
    const res = evaluateBracketExpr(bracketMatch[1] ?? "", allowedHosts);
    return res
      ? { vars: res.vars, negated: leadingNeg !== res.hasNegation }
      : null;
  }

  if (/\bgrep\b/.test(trimmed)) {
    const pipeMatch = /^(.+?)\|\s*grep\b(.*)$/.exec(trimmed);
    const producer = pipeMatch ? (pipeMatch[1] ?? "") : "";
    const grepRest = (pipeMatch ? pipeMatch[2] : trimmed) ?? "";
    const hereMatch = /<<<\s*(.+)$/.exec(grepRest);
    const inputVars = extractVars(hereMatch ? (hereMatch[1] ?? "") : producer);
    if (
      shellTokens(grepRest).some((t) =>
        isPinnedRegexPattern(t, allowedHosts),
      ) &&
      inputVars.length === 1 &&
      inputVars[0]
    ) {
      return { vars: [inputVars[0]], negated: leadingNeg };
    }
  }

  const swFn = /\bstartsWith\(\s*([^,()]+?)\s*,\s*["']([^"']+)["']/.exec(
    trimmed,
  );
  if (
    swFn &&
    isPinnedBoundaryPattern(swFn[2] ?? "", { requireSlash: true, allowedHosts })
  ) {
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
    swMethod?.[1] &&
    isPinnedBoundaryPattern(swMethod[2] ?? "", {
      requireSlash: true,
      allowedHosts,
    })
  ) {
    return {
      vars: [swMethod[1].replace(/^!/, "")],
      negated: leadingNeg || swMethod[1].startsWith("!"),
    };
  }

  const groovyRegex = /([A-Za-z_][A-Za-z0-9_.]*)\s*==~\s*([^\s)]+)/.exec(
    trimmed,
  );
  if (
    groovyRegex?.[1] &&
    isPinnedRegexPattern(groovyRegex[2] ?? "", allowedHosts)
  ) {
    return { vars: [groovyRegex[1]], negated: leadingNeg };
  }
  return null;
}

/** @param {string[]} tokens */
export function hasHardenedCurlFlags(tokens) {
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

/**
 * Inspect `curl` arguments for parameterized URLs and literal, propagated, or unresolved header variables.
 *
 * @param {string} cmd
 * @param {string[]} tokens
 * @param {Map<string, string>} stringVars
 * @param {Set<string>} bearerHeaderVars
 */
export function inspectCurlArgs(cmd, tokens, stringVars, bearerHeaderVars) {
  /** @type {string[]} */
  const urls = [];
  let hasUnresolvedHeaderVar = false;
  const checkHeaderVal = (/** @type {string} */ rawVal) => {
    const exp = expandShellVars(rawVal, stringVars);
    if (/Authorization\s*:\s*(?:Bearer\b|\$)/i.test(exp)) return true;
    return (
      rawVal.includes("$") &&
      exp.includes("$") &&
      !/^[A-Za-z0-9_-]+\s*:/i.test(exp.trim())
    );
  };
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? "";
    if (tok === "-H" || tok === "--header") {
      if (checkHeaderVal(tokens[i + 1] ?? "")) hasUnresolvedHeaderVar = true;
      i += 1;
    } else if (tok.startsWith("--header=")) {
      if (checkHeaderVal(tok.slice(9))) hasUnresolvedHeaderVar = true;
    } else if (tok.startsWith("-H") && tok.length > 2) {
      if (checkHeaderVal(tok.slice(2))) hasUnresolvedHeaderVar = true;
    } else if (tok === "--url") {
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
  const expandedCmd = expandShellVars(cmd, stringVars);
  const sendsBearer =
    hasUnresolvedHeaderVar ||
    /Authorization\s*:\s*Bearer\b/i.test(cmd) ||
    /Authorization\s*:\s*Bearer\b/i.test(expandedCmd) ||
    tokens.some((t) => extractVars(t).some((v) => bearerHeaderVars.has(v)));
  return { urls, sendsBearer };
}
