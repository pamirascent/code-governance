// CI curl rule: require `--disable --globoff --proto '=https'` and approved HTTPS host pinning on bearer curl URLs.
import {
  closeIfBranch,
  countBlockBraces,
  evalSingleConditionPart,
  extractWithCredentialsVars,
  hasHardenedCurlFlags,
  inspectCurlArgs,
  nonEchoTerminates,
  propagateHeaderFixpoint,
  recordCredentialUrlGuards,
  splitShellStatements,
  splitTopLevelBooleans,
  stepIfControl,
} from "./ci-curl-scope.js";
import {
  combineClauseResults,
  extractVars,
  isParameterizedOrigin,
  isPinnedBoundaryPattern,
  joinContinuations,
  originVars,
  scanTripleQuoteBoundaries,
  shellTokens,
  splitPipesOutsideQuotes,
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
  isElif: false,
  isOtherIf: false,
  isNegatedIf: false,
  isPositiveIf: false,
  elifExits: false,
};

/**
 * Extract variables validated by genuine comparison/pattern/regex checks on one logical line.
 *
 * @param {string} trimmed
 * @param {readonly string[] | undefined} allowedHosts
 */
function lineValidationInfo(trimmed, allowedHosts) {
  const combine = (/** @type {string[]} */ p, /** @type {string[]} */ o) =>
    combineClauseResults(
      p.map((c) => evalSingleConditionPart(c, allowedHosts)),
      o,
    );
  if (/^(?:if|elif)\b/.test(trimmed)) {
    const isElif = /^elif\b/.test(trimmed);
    const raw = trimmed.replace(/^(?:if|elif)\s+/, "");
    const thenMatch = /^(.*?)(?:;\s*|\s+)then\b(.*)$/.exec(raw);
    const condExpr = (thenMatch ? (thenMatch[1] ?? "") : raw).trim();
    const thenTail = thenMatch ? (thenMatch[2] ?? "") : "";
    const { parts, ops } = splitTopLevelBooleans(condExpr);
    const cond = combine(parts, ops);
    const vars = cond ? cond.vars : [];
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
      if (isElif || /\belif\b/.test(thenTail) || vars.length === 0 || !cond) {
        return emptyValidation;
      }
      const failFast = cond.hasNegation
        ? nonEchoTerminates(thenBody)
        : Boolean(elseMatch && nonEchoTerminates(elseBody));
      return { ...emptyValidation, vars, failFast };
    }
    const isNegated = Boolean(cond && vars.length > 0 && cond.hasNegation);
    const isPositive = Boolean(
      cond && vars.length > 0 && !cond.hasNegation && !elseMatch,
    );
    if (isElif) {
      return {
        ...emptyValidation,
        vars,
        isElif: true,
        isOtherIf: !isNegated && !isPositive,
        isNegatedIf: isNegated,
        isPositiveIf: isPositive,
        elifExits: nonEchoTerminates(thenBody),
      };
    }
    return {
      ...emptyValidation,
      vars,
      isOtherIf: vars.length === 0 && !elseMatch,
      isNegatedIf: isNegated,
      isPositiveIf: isPositive,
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
    } else break;
  }
  const cond = combine(parts, ops);
  if (!cond || cond.vars.length === 0) return emptyValidation;
  return {
    ...emptyValidation,
    vars: cond.vars,
    failFast: hasOrExit && !cond.hasNegation,
    sameLineAndVars: hasAndCmd && !cond.hasNegation ? cond.vars : [],
  };
}

/**
 * Update assignment tracking (`rawAssignments`, fixpoint `stringVars`/`bearerHeaderVars`, and `validatedVars`).
 *
 * @param {string} stmt
 * @param {Set<string>} validatedVars
 * @param {Set<string>} bearerHeaderVars
 * @param {Map<string, string>} rawAssignments
 * @param {Map<string, string>} stringVars
 */
function applyAssignment(
  stmt,
  validatedVars,
  bearerHeaderVars,
  rawAssignments,
  stringVars,
) {
  const assign =
    /^(?:(?:export|local|readonly|declare(?:\s+-[a-zA-Z]+)*)\s+)?([A-Za-z_][A-Za-z0-9_]*)(\+?=)(.*)/.exec(
      stmt,
    );
  if (!assign || stmt.startsWith("[[") || stmt.startsWith("[")) return;
  const lhs = assign[1] ?? "";
  const append = assign[2] === "+=";
  const rhs = (assign[3] ?? "").trim();
  const rhsClean = rhs.replace(/^["']|["']$/g, "");
  if (append || /\$\(|`/.test(rhsClean) || !rhsClean)
    rawAssignments.delete(lhs);
  else {
    if (!rawAssignments.has(lhs) && rawAssignments.size >= 256) {
      const oldest = rawAssignments.keys().next().value;
      if (oldest !== undefined) rawAssignments.delete(oldest);
    }
    rawAssignments.set(lhs, rhsClean.slice(0, 256));
  }
  propagateHeaderFixpoint(rawAssignments, stringVars, bearerHeaderVars);

  const safeRhs =
    /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})(?:\/[^\r\n`]*)?$/.exec(
      rhsClean,
    );
  const baseVar = safeRhs?.[1] ?? safeRhs?.[2];
  if (
    !append &&
    baseVar &&
    !/\$\(/.test(rhsClean) &&
    validatedVars.has(baseVar)
  ) {
    validatedVars.add(lhs);
  } else validatedVars.delete(lhs);
}

/** @typedef {import("./ci-curl-scope.js").IfFrame} IfFrame */

/** @param {IfFrame[]} ifStack @param {{ vars: string[]; isElif: boolean; isOtherIf: boolean; isNegatedIf: boolean; isPositiveIf: boolean; elifExits: boolean }} v @param {Set<string>} validatedVars */
function pushOrSwitchIf(ifStack, v, validatedVars) {
  const kind = v.isPositiveIf
    ? "positive"
    : v.isNegatedIf
      ? "negated"
      : "other";
  if (v.isElif) {
    const top = ifStack.at(-1);
    if (!top) return;
    closeIfBranch(top, validatedVars);
    top.hasElif = true;
    top.kind = kind;
    top.vars = v.vars;
    top.sawExit = v.elifExits;
    if (v.isPositiveIf) for (const name of v.vars) validatedVars.add(name);
    return;
  }
  if (!v.isPositiveIf && !v.isNegatedIf && !(ifStack.length > 0 && v.isOtherIf))
    return;
  const preValidated = new Set(validatedVars);
  if (v.isPositiveIf) for (const name of v.vars) validatedVars.add(name);
  ifStack.push({
    preValidated,
    kind,
    vars: v.vars,
    sawExit: false,
    hasElif: false,
    hasElse: false,
    commonValidated: null,
  });
}

/**
 * RRDPLAT-608: CI scripts (`Jenkinsfile*`, `.sh`, workflows) sending `Authorization: Bearer` to parameter-controlled
 * `curl` URLs must pass `--disable --globoff --proto '=https'` and validate destination variables against approved HTTPS hosts.
 *
 * @type {Rule}
 */
export function ciCurlUnpinnedBearer(repo, config) {
  const allowedHosts = config?.ciCurl?.allowedHosts;
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, ciScriptGlobs) && !matches(p, ciCurlExcludedGlobs),
  )) {
    const source = repo.read(path).replace(/\r\n|\r/g, "\n");
    if (!/\bcurl\b/.test(source)) continue;
    const isYaml = /\.ya?ml$/i.test(path);
    const isJenkins = /(?:^|\/)Jenkinsfile/i.test(path);
    /** @type {Set<string>} */
    const validatedVars = new Set();
    /** @type {Set<string>} */
    const bearerHeaderVars = new Set();
    /** @type {Map<string, string>} */
    const rawAssignments = new Map();
    /** @type {Map<string, string>} */
    const stringVars = new Map();
    /** @type {Set<string>} */
    const credentialVars = new Set();

    /** @type {{ vars: string[]; pinnedMatched: boolean; wildcardSeen: boolean; wildcardExits: boolean; inWildcard: boolean } | null} */
    let caseState = null;
    /** @type {IfFrame[]} */
    const ifStack = [];
    let braceDepth = 0;
    /** @type {"'''" | '"""' | null} */
    let activeTripleQuote = null;
    /** @type {{ entryDepth: number; sawOpen: boolean; outerValidated: Set<string>; outerRaw: Map<string, string>; outerCredVars: Set<string> }[]} */
    const fnStack = [];

    const resetScope = (/** @type {boolean} */ keepWorkflowVars) => {
      if (keepWorkflowVars) {
        for (const v of [...validatedVars]) {
          if (!v.includes(".")) validatedVars.delete(v);
        }
      } else validatedVars.clear();
      bearerHeaderVars.clear();
      rawAssignments.clear();
      stringVars.clear();
      credentialVars.clear();

      caseState = null;
      ifStack.length = 0;
    };

    const resetShellBlockScope = () => {
      const savedCreds = [...credentialVars];
      resetScope(false);
      for (const v of savedCreds) credentialVars.add(v);
    };

    for (const { line, text } of joinContinuations(source)) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed)) continue;

      /** @type {{ nextQuote: "'''" | '"""' | null; entered: boolean; exited: boolean }} */
      const tq =
        isJenkins || activeTripleQuote || /\bsh\b/.test(trimmed)
          ? scanTripleQuoteBoundaries(trimmed, activeTripleQuote)
          : { nextQuote: activeTripleQuote, entered: false, exited: false };
      activeTripleQuote = tq.nextQuote;
      if (tq.entered) resetShellBlockScope();

      if (
        isYaml &&
        (/^\s*jobs\s*:/.test(text) ||
          /^\s{2}[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(text))
      ) {
        resetScope(false);
        fnStack.length = 0;
      } else if (isYaml && /^\s*-\s+(?:name|uses|run)\s*:/.test(text)) {
        resetScope(true);
        fnStack.length = 0;
      } else if (
        /^(?:function\s+[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*\s*\(\s*\)\s*(?:\{|$)|def\s+[A-Za-z_]|stage\s*\()/.test(
          trimmed,
        )
      ) {
        fnStack.push({
          entryDepth: braceDepth,
          sawOpen: false,
          outerValidated: new Set(validatedVars),
          outerRaw: new Map(rawAssignments),
          outerCredVars: new Set(credentialVars),
        });
        resetScope(false);
      }

      for (const v of extractWithCredentialsVars(trimmed))
        credentialVars.add(v);
      recordCredentialUrlGuards(
        trimmed,
        credentialVars,
        allowedHosts,
        validatedVars,
      );

      stepIfControl(trimmed, ifStack, validatedVars);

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
            isPinnedBoundaryPattern(pat, { allowedHosts }) &&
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
          } else for (const v of caseState.vars) validatedVars.delete(v);
          caseState = null;
        }
      }

      const validation = lineValidationInfo(trimmed, allowedHosts);
      if (validation.failFast) {
        for (const v of validation.vars) validatedVars.add(v);
      } else {
        pushOrSwitchIf(ifStack, validation, validatedVars);
      }

      for (const stmt of splitShellStatements(trimmed)) {
        const braces = countBlockBraces(stmt);
        if (fnStack.length > 0) {
          const topFn = fnStack.at(-1);
          if (topFn && braces.opens > 0) topFn.sawOpen = true;
        }
        braceDepth = Math.max(0, braceDepth + braces.delta);
        while (fnStack.length > 0) {
          const topFn = fnStack.at(-1);
          if (!topFn || !topFn.sawOpen || braceDepth > topFn.entryDepth) break;
          fnStack.pop();
          resetScope(false);
          for (const v of topFn.outerValidated) validatedVars.add(v);
          for (const [k, v] of topFn.outerRaw) rawAssignments.set(k, v);
          for (const v of topFn.outerCredVars) credentialVars.add(v);
          propagateHeaderFixpoint(rawAssignments, stringVars, bearerHeaderVars);
        }
        applyAssignment(
          stmt,
          validatedVars,
          bearerHeaderVars,
          rawAssignments,
          stringVars,
        );
        if (!/\bcurl\b/.test(stmt)) continue;
        for (const seg of splitPipesOutsideQuotes(stmt)) {
          const curlAt = seg.search(/\bcurl\b/);
          if (curlAt === -1) continue;
          const cmd = seg.slice(curlAt);
          const tokens = shellTokens(cmd);
          const { insecure, args, urls, sendsBearer } = inspectCurlArgs(
            cmd,
            tokens,
            stringVars,
            bearerHeaderVars,
          );
          if (!sendsBearer) continue;
          const paramUrls = urls.filter(isParameterizedOrigin);
          if (!insecure && paramUrls.length === 0) continue;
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
          if (!insecure && hasHardenedCurlFlags(args) && allPinned) continue;
          findings.push({
            rule: "ci-curl-unpinned-bearer",
            path,
            line,
            severity: "warning",
            message: insecure
              ? "Remove -k or --insecure from credentialed curl"
              : "curl sends Authorization: Bearer to a parameter-controlled URL without `--disable --globoff --proto '=https'` and approved HTTPS host boundary validation",
            text: "curl [redacted]",
          });
        }
      }

      if (tq.exited) resetShellBlockScope();
    }
  }
  return findings;
}
