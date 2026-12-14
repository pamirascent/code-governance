// CI curl rule: require `--disable --globoff` and per-variable pinned HTTPS validation on bearer curl URLs.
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

const pinnedHttpsHost =
  /https:\/\/(?:\(?[A-Za-z0-9\\_-]+(?:\.[A-Za-z0-9\\_-]+)+|localhost\b|127\\?\.0\\?\.0\\?\.1\b)/i;
const failTerminator = /\b(?:exit|return|die|err(?:or)?|abort|fail)\b/i;

/** @param {string} segment */
function shellTokens(segment) {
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
function isParameterizedOrigin(url) {
  const cleaned = url.replace(/^["']|["']$/g, "");
  if (cleaned.startsWith("$")) return true;
  return /^https?:\/\/[^/]*\$/i.test(cleaned);
}

/** @param {string} text @returns {string[]} */
function extractVars(text) {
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
function originVars(url) {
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

/** @param {string} source @returns {{ line: number; text: string }[]} */
function joinContinuations(source) {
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

const emptyValidation = {
  vars: /** @type {string[]} */ ([]),
  failFast: false,
  sameLineAndVars: /** @type {string[]} */ ([]),
  isNegatedIf: false,
  isPositiveIf: false,
};

/**
 * Extract variables validated by genuine comparison/pattern/regex checks on one line.
 * Plain variable assignments such as `PINNED_HOST=https://...` never validate any URL variable.
 *
 * @param {string} trimmed
 * @returns {{ vars: string[]; failFast: boolean; sameLineAndVars: string[]; isNegatedIf: boolean; isPositiveIf: boolean }}
 */
function lineValidationInfo(trimmed) {
  /** @type {Set<string>} */
  const vars = new Set();
  let matchedComparison = false;
  let hasNegation = false;

  const bracketMatches = [
    ...trimmed.matchAll(/\[\[(.+?)\]\]/g),
    ...trimmed.matchAll(/(?:^|[;&|\s])\[([^[\]]+?)\](?=$|[;&|\s])/g),
  ];
  for (const m of bracketMatches) {
    const expr = m[1] ?? "";
    if (!pinnedHttpsHost.test(expr)) continue;
    if (!/(?:=~|==|!=|\s=\s)/.test(expr)) continue;
    matchedComparison = true;
    if (/!=/.test(expr)) hasNegation = true;
    for (const v of extractVars(expr)) vars.add(v);
  }

  for (const m of trimmed.matchAll(
    /(?:^|[;&|]\s*)test\s+(.+?)(?=(?:\s*(?:&&|\|\||;)|$))/g,
  )) {
    const expr = m[1] ?? "";
    if (!pinnedHttpsHost.test(expr) || !/(?:!=|\s=\s)/.test(expr)) continue;
    matchedComparison = true;
    if (/!=/.test(expr)) hasNegation = true;
    for (const v of extractVars(expr)) vars.add(v);
  }

  if (/\bgrep\b/.test(trimmed)) {
    const pipeMatch = /^(.+?)\|\s*grep\b(.*)$/.exec(trimmed);
    const grepTarget = pipeMatch ? (pipeMatch[1] ?? "") : "";
    const grepRest = (pipeMatch ? pipeMatch[2] : trimmed) ?? "";
    const grepCmd = grepRest.split(/&&|\|\||;/)[0] ?? "";
    if (pinnedHttpsHost.test(grepCmd)) {
      matchedComparison = true;
      for (const v of extractVars(`${grepTarget} ${grepCmd}`)) vars.add(v);
    }
  }

  for (const m of trimmed.matchAll(
    /\bstartsWith\(\s*([^,()]+?)\s*,\s*["']([^"']+)["']/g,
  )) {
    if (!pinnedHttpsHost.test(m[2] ?? "")) continue;
    matchedComparison = true;
    const arg = (m[1] ?? "").trim();
    for (const v of extractVars(arg)) vars.add(v);
    const ident = /^!?([A-Za-z_][A-Za-z0-9_.]*)$/.exec(arg)?.[1];
    if (ident) vars.add(ident);
  }

  for (const m of trimmed.matchAll(
    /([A-Za-z_][A-Za-z0-9_.]*)\s*\??\.\s*startsWith\(\s*["']([^"']+)["']/g,
  )) {
    if (!pinnedHttpsHost.test(m[2] ?? "")) continue;
    matchedComparison = true;
    if (m[1]) vars.add(m[1]);
  }

  for (const m of trimmed.matchAll(
    /([A-Za-z_][A-Za-z0-9_.]*)\s*==~\s*\/?([^/\s)]+)/g,
  )) {
    const unescaped = (m[2] ?? "").replace(/\\\//g, "/");
    if (!pinnedHttpsHost.test(unescaped)) continue;
    matchedComparison = true;
    if (m[1]) vars.add(m[1]);
  }

  if (!matchedComparison || vars.size === 0) return emptyValidation;

  if (/^\s*(?:if|elif)\s+!/.test(trimmed) || trimmed.includes("! ")) {
    hasNegation = true;
  }
  const hasOrExit = /\|\|\s*(?:exit|return|die|err(?:or)?|abort|fail)\b/i.test(
    trimmed,
  );
  const isIfHeader = /^(?:if|elif)\b/.test(trimmed);
  const inlineIfExits =
    isIfHeader && /\bthen\b/.test(trimmed) && failTerminator.test(trimmed);
  const failFast =
    (!isIfHeader && hasOrExit) || (isIfHeader && hasNegation && inlineIfExits);
  const sameLineAndVars = !hasNegation && /&&/.test(trimmed) ? [...vars] : [];

  return {
    vars: [...vars],
    failFast,
    sameLineAndVars,
    isNegatedIf: isIfHeader && !inlineIfExits && hasNegation,
    isPositiveIf:
      isIfHeader && !inlineIfExits && !hasNegation && !/\bfi\b/.test(trimmed),
  };
}

/**
 * RRDPLAT-608: CI scripts (`Jenkinsfile*`, `.sh`, workflows) sending `Authorization: Bearer` to parameter-controlled
 * `curl` URLs must pass `--disable --globoff` and validate each destination variable against a pinned HTTPS host.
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
    const logicalLines = joinContinuations(source);
    /** @type {Set<string>} */
    const validatedVars = new Set();
    /** @type {{ vars: string[]; pinnedMatched: boolean; wildcardSeen: boolean; wildcardExits: boolean; inWildcard: boolean } | null} */
    let caseState = null;
    /** @type {{ kind: "positive" | "negated"; vars: string[]; sawExit: boolean; inElse: boolean }[]} */
    const ifStack = [];

    for (const { line, text } of logicalLines) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed)) continue;

      if (
        isYaml &&
        (/^\s*(?:jobs)\s*:/.test(text) ||
          /^\s{2}[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(text))
      ) {
        validatedVars.clear();
        caseState = null;
        ifStack.length = 0;
      } else if (isYaml && /^\s*-\s+(?:name|uses|run)\s*:/.test(text)) {
        for (const v of [...validatedVars]) {
          if (!v.includes(".")) validatedVars.delete(v);
        }
        caseState = null;
        ifStack.length = 0;
      } else if (
        /^(?:function\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*\s*\(\s*\)\s*\{|def\s+[A-Za-z_]|stage\s*\()/.test(
          trimmed,
        )
      ) {
        validatedVars.clear();
        caseState = null;
        ifStack.length = 0;
      }

      if (/^\s*else\b/.test(trimmed) && ifStack.length > 0) {
        const top = ifStack.at(-1);
        if (top) {
          top.inElse = true;
          if (top.kind === "positive") {
            for (const v of top.vars) validatedVars.delete(v);
          }
        }
      } else if (/^\s*fi\b/.test(trimmed) && ifStack.length > 0) {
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
          const armBody = (
            lineToScan
              .slice((patMatch.index ?? 0) + patMatch[0].length)
              .split(/;;|\besac\b/)[0] ?? ""
          ).trim();
          if (pat === "*") {
            caseState.wildcardSeen = true;
            caseState.inWildcard = !lineToScan
              .slice((patMatch.index ?? 0) + patMatch[0].length)
              .includes(";;");
            if (failTerminator.test(armBody)) caseState.wildcardExits = true;
            for (const v of caseState.vars) validatedVars.delete(v);
          } else if (
            pinnedHttpsHost.test(pat) &&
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

      const assign =
        /^(?:(?:export|local|readonly|declare(?:\s+-[a-zA-Z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)=([^=].*|$)/.exec(
          trimmed,
        );
      if (assign && !trimmed.startsWith("[[") && !trimmed.startsWith("[")) {
        const lhs = assign[1] ?? "";
        const rhsVars = extractVars(assign[2] ?? "");
        if (rhsVars.length > 0 && rhsVars.every((v) => validatedVars.has(v))) {
          validatedVars.add(lhs);
        } else {
          validatedVars.delete(lhs);
        }
      }

      if (!/\bcurl\b/.test(trimmed)) continue;
      const segments = trimmed.split(/&&|\|\||;|\||\n|'''|"""/);
      for (const seg of segments) {
        const curlAt = seg.search(/\bcurl\b/);
        if (curlAt === -1) continue;
        const cmd = seg.slice(curlAt);
        if (!/Authorization\s*:\s*Bearer\b/i.test(cmd)) continue;
        const tokens = shellTokens(cmd);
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
                validatedVars.has(v) || validation.sameLineAndVars.includes(v),
            )
          );
        });
        if (hasDisable && hasGloboff && allPinned) continue;
        findings.push({
          rule: "ci-curl-unpinned-bearer",
          path,
          line,
          message:
            "curl sends Authorization: Bearer to a parameter-controlled URL without `--disable --globoff` and pinned HTTPS host validation for its URL variable",
          text: cmd.slice(0, 120),
        });
      }
    }
  }
  return findings;
}
