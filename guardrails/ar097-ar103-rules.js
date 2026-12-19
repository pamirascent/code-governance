// Static guardrails for AR-097 to AR-103 (heap floor, cutover probe, spending UI, workflow allowlist, audit proof).
import { parseDocument, isScalar, visit } from "yaml";
import { isRecord, parseJsoncLoose } from "./dependency-rules.js";
import { matches, testGlobs } from "./shared.js";
import { lineLocator } from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./index.js").GuardrailsConfig} GuardrailsConfig */

const minPortalHeapMb = 6144;
const heapFlagPattern = /--max-old-space-size(?:=|\s+)(\d+)/g;
const portalTscPattern = /\btsc\b[^\n;&|]*tsconfig\.portal\.json/;
const gatewayPortPattern = /:3001(?![0-9])/;
const originVerifyPattern = /x-origin-verify/i;
const spacedCurrencyPattern = /US\$\s*\d[\d,]*(?:\s+\.\s*|\.\s+)\d+/g;
const spacedTemplateCurrencyPattern = /US\$\$\{[^}]+\}\s+\.\s*/g;
const invoiceSourcePattern = /google\s+ai\s+ultra/i;
const errorBannerPattern =
  /(?:role\s*=\s*["']alert["']|(?:variant|tone|severity)\s*=\s*["'](?:error|danger)["']|\b(?:alert-danger|alert-error|error-banner|bg-red-|text-red-|border-red-)|\bisError\s*:\s*true\b|\bstatus\s*:\s*["']error["'])/i;
const pinnedActionRefPattern = /@[0-9a-f]{40}$/;
const defaultAllowedWorkflowActions = [
  "actions/*",
  "aws-actions/*",
  "github/*",
  "pamirascent/*",
  "buildproveship/*",
];

/**
 * Strip trailing single-line shell or JS comments without breaking URL schemes.
 *
 * @param {string} line
 * @param {boolean} isShell
 */
function stripInlineComment(line, isShell) {
  if (isShell) {
    return line.replace(/^\s*#.*$/, "").replace(/\s+#.*$/, "");
  }
  return line.replace(/^\s*\/\/.*$/, "").replace(/\s+\/\/.*$/, "");
}

/**
 * Join backslash-continued shell lines while keeping the original starting line number.
 *
 * @param {string[]} lines
 * @returns {{ line: number; text: string }[]}
 */
function joinShellLines(lines) {
  /** @type {{ line: number; text: string }[]} */
  const joined = [];
  let i = 0;
  while (i < lines.length) {
    const startLine = i + 1;
    let current = stripInlineComment(lines[i] ?? "", true);
    while (current.trimEnd().endsWith("\\") && i + 1 < lines.length) {
      i += 1;
      const next = stripInlineComment(lines[i] ?? "", true);
      current = `${current.trimEnd().slice(0, -1)} ${next.trim()}`;
    }
    joined.push({ line: startLine, text: current });
    i += 1;
  }
  return joined;
}

/**
 * AR-098: Enforce >= 6144 MB Node heap floor in Dockerfiles and portal `tsc -p tsconfig.portal.json` scripts.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function dockerfileNodeHeapFloor(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (matches(path, testGlobs)) continue;
    const isDocker = matches(path, "**/{Dockerfile,Dockerfile.*,*.Dockerfile}");
    const isPkg = matches(path, "**/package.json");
    if (!isDocker && !isPkg) continue;
    const source = repo.read(path);
    if (isPkg) {
      const manifest = parseJsoncLoose(source);
      const scripts =
        isRecord(manifest) && isRecord(manifest.scripts)
          ? manifest.scripts
          : {};
      for (const [name, cmd] of Object.entries(scripts)) {
        if (typeof cmd !== "string" || !portalTscPattern.test(cmd)) continue;
        const values = [...cmd.matchAll(heapFlagPattern)].map((m) =>
          Number(m[1]),
        );
        const maxHeap = values.length > 0 ? Math.max(...values) : 0;
        if (maxHeap < minPortalHeapMb) {
          findings.push({
            rule: "dockerfile-node-heap-floor",
            path,
            line: 0,
            message: `AR-098: script "${name}" runs tsconfig.portal.json with heap ${String(maxHeap)} MB; allocate at least ${String(minPortalHeapMb)} MB (--max-old-space-size=6144 or 8192).`,
            text: cmd,
          });
        }
      }
      continue;
    }

    const lines = source.split("\n");
    let stageHeapMb = 0;
    for (const { line, text } of joinShellLines(lines)) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      if (/^FROM\s+/i.test(trimmed)) {
        stageHeapMb = 0;
        continue;
      }
      const values = [...trimmed.matchAll(heapFlagPattern)].map((m) =>
        Number(m[1]),
      );
      const lowest = values.length > 0 ? Math.min(...values) : -1;
      const highest = values.length > 0 ? Math.max(...values) : 0;
      if (lowest >= 0 && lowest < minPortalHeapMb) {
        findings.push({
          rule: "dockerfile-node-heap-floor",
          path,
          line,
          message: `AR-098: Dockerfile allocates --max-old-space-size=${String(lowest)} MB; use at least ${String(minPortalHeapMb)} MB (6144 or 8192).`,
          text: trimmed,
        });
      }
      if (/^ENV\s+/i.test(trimmed) && highest > 0) {
        stageHeapMb = highest;
      }
      if (
        portalTscPattern.test(trimmed) &&
        Math.max(stageHeapMb, highest) < minPortalHeapMb
      ) {
        findings.push({
          rule: "dockerfile-node-heap-floor",
          path,
          line,
          message: `AR-098: Dockerfile runs tsconfig.portal.json without a >= ${String(minPortalHeapMb)} MB Node heap limit in this build stage.`,
          text: trimmed,
        });
      }
    }
  }
  return findings;
}

/**
 * AR-099: Cutover/release probes hitting gateway :3001 must pass X-Origin-Verify (or probe internal :33101).
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function cutoverProbeOriginVerify(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (matches(path, testGlobs) || /\.(?:md|mdx|txt|json)$/i.test(path)) {
      continue;
    }
    const isShell = /\.(?:sh|bash|zsh|ya?ml)$/i.test(path);
    const isScript = isShell || /\.(?:py|[cm]?[jt]s)$/i.test(path);
    if (!isScript) continue;
    const isCutoverFile = /(?:cutover|release|deploy|smoke|health)/i.test(path);
    const lines = repo.read(path).split("\n");
    if (isShell) {
      for (const { line, text } of joinShellLines(lines)) {
        const trimmed = text.trim();
        if (
          !trimmed ||
          !/\bcurl\b/.test(trimmed) ||
          !gatewayPortPattern.test(trimmed) ||
          originVerifyPattern.test(trimmed)
        ) {
          continue;
        }
        findings.push({
          rule: "cutover-probe-origin-verify",
          path,
          line,
          message:
            "AR-099: curl probes gateway :3001 without X-Origin-Verify; pass X-Origin-Verify or probe internal loopback :33101.",
          text: trimmed,
        });
      }
      continue;
    }
    if (!isCutoverFile) continue;
    for (let i = 0; i < lines.length; i += 1) {
      const cleaned = stripInlineComment(
        lines[i] ?? "",
        path.endsWith(".py"),
      ).trim();
      if (!cleaned || !gatewayPortPattern.test(cleaned)) continue;
      if (
        !/\b(?:curl|urlopen|requests\.(?:get|post|request)|fetch)\b/.test(
          cleaned,
        )
      ) {
        continue;
      }
      const windowStart = Math.max(0, i - 2);
      const windowEnd = Math.min(lines.length, i + 4);
      const context = lines
        .slice(windowStart, windowEnd)
        .map((l) => stripInlineComment(l, path.endsWith(".py")))
        .join("\n");
      if (!originVerifyPattern.test(context)) {
        findings.push({
          rule: "cutover-probe-origin-verify",
          path,
          line: i + 1,
          message:
            "AR-099: probe targets gateway :3001 without X-Origin-Verify; pass X-Origin-Verify or probe internal loopback :33101.",
          text: cleaned,
        });
      }
    }
  }
  return findings;
}

/**
 * AR-100: Enforce strict currency formatting and ban red error banners on invoice-backed live sources.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function spendingCurrencyAndBannerContract(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (matches(path, testGlobs)) continue;
    if (!/\.(?:[cm]?[jt]sx?|html?)$/i.test(path)) continue;
    const source = repo.read(path);
    const isFinancePath =
      /(?:spending|invoices?|billing|vault|finops|admin-?overview|platform-?cost)/i.test(
        path,
      );
    const mentionsFinanceSurface =
      /#platform\/spending/i.test(source) || invoiceSourcePattern.test(source);
    if (!isFinancePath && !mentionsFinanceSurface) continue;

    const lines = source.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i] ?? "";
      const cleaned = stripInlineComment(raw, false).trim();
      if (!cleaned || cleaned.startsWith("<!--") || cleaned.startsWith("*")) {
        continue;
      }
      if (
        spacedCurrencyPattern.test(cleaned) ||
        spacedTemplateCurrencyPattern.test(cleaned)
      ) {
        spacedCurrencyPattern.lastIndex = 0;
        spacedTemplateCurrencyPattern.lastIndex = 0;
        findings.push({
          rule: "spending-currency-and-banner-contract",
          path,
          line: i + 1,
          message:
            "AR-100: spaced currency decimal violates US$\\d[\\d,]*\\.\\d{2} formatting contract.",
          text: cleaned,
        });
      }
      if (invoiceSourcePattern.test(cleaned)) {
        const windowText = lines
          .slice(Math.max(0, i - 3), Math.min(lines.length, i + 4))
          .map((l) => stripInlineComment(l, false))
          .join("\n");
        if (errorBannerPattern.test(windowText)) {
          findings.push({
            rule: "spending-currency-and-banner-contract",
            path,
            line: i + 1,
            message:
              "AR-100: invoice-backed or unconfigured live source (Google AI Ultra) must not render a red/error banner.",
            text: cleaned,
          });
        }
      }
    }
  }
  return findings;
}

/**
 * AR-101: Audit every third-party `uses:` action in `.github/workflows/*.yml` for 40-char SHA pinning and org allowlist.
 *
 * @param {RepoFiles} repo
 * @param {GuardrailsConfig} config
 * @returns {Finding[]}
 */
function workflowUsesShaAndAllowlist(repo, config) {
  const allowlist =
    config.ar097?.allowedWorkflowActions ?? defaultAllowedWorkflowActions;
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (!matches(path, ".github/workflows/*.{yml,yaml}")) continue;
    const source = repo.read(path);
    const locate = lineLocator(source);
    const doc = parseDocument(source);
    visit(doc, {
      Pair(_, pair) {
        if (!isScalar(pair.key) || String(pair.key.value) !== "uses") return;
        if (!isScalar(pair.value) || typeof pair.value.value !== "string") {
          return;
        }
        const ref = pair.value.value.trim();
        if (ref.startsWith("./") || ref.startsWith("docker://")) return;
        const actionPath = ref.split("@")[0] ?? ref;
        const line = locate(pair.value.range?.[0] ?? 0);
        const isPinned = pinnedActionRefPattern.test(ref);
        const isAllowed = allowlist.some((pattern) =>
          matches(actionPath, pattern),
        );
        if (!isPinned || !isAllowed) {
          const reason = !isPinned
            ? "missing full 40-char commit SHA pin"
            : "not in configured org selected-actions allowlist";
          findings.push({
            rule: "workflow-uses-sha-and-allowlist",
            path,
            line,
            message: `AR-101: workflow action "${ref}" is ${reason}.`,
            text: `uses: ${ref}`,
          });
        }
      },
    });
  }
  return findings;
}

/**
 * AR-103: Require `## Anti-Repeat Prevention` in every `audit.md` with root-cause, regression test, and AR-xxx guard.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function auditAntiRepeatSection(repo) {
  /** @type {Finding[]} */
  const findings = [];
  const placeholder = /^(?:todo|tbd|n\/a|none|pending|-+)?$/i;
  /** @param {string} section @param {RegExp} label */
  const hasFilledClause = (section, label) => {
    const match = label.exec(section);
    if (!match) return false;
    const after = (
      section.slice(match.index + match[0].length).split("\n")[0] ?? ""
    )
      .replace(/^[*\s:`-]+/, "")
      .trim();
    return after.length >= 4 && !placeholder.test(after);
  };
  for (const path of repo.paths) {
    if (!/(?:^|\/)audit\.md$/i.test(path)) continue;
    const source = repo.read(path);
    const heading = /^##\s+Anti-Repeat Prevention\b.*$/m.exec(source);
    if (!heading) {
      findings.push({
        rule: "audit-anti-repeat-section",
        path,
        line: 1,
        message:
          "AR-103: audit.md must include a '## Anti-Repeat Prevention' section documenting root-cause class, regression test, and AR-xxx / CI guard.",
      });
      continue;
    }
    const start = heading.index + heading[0].length;
    const rest = source.slice(start);
    const nextHeading = /^##\s+/m.exec(rest);
    const body = nextHeading ? rest.slice(0, nextHeading.index) : rest;
    const hasRootCause = hasFilledClause(
      body,
      /root[- ]cause(?:\s+class)?\s*[:-]/i,
    );
    const hasTest = hasFilledClause(
      body,
      /regression\s+test(?:\s+added)?\s*[:-]/i,
    );
    const hasGuard =
      /\bAR-\d{3}\b/.test(body) ||
      hasFilledClause(
        body,
        /(?:permanent\s+guard|CI\s+guard|guardrail)[^:\n]*[:-]/i,
      );
    if (!hasRootCause || !hasTest || !hasGuard) {
      const missing = [
        !hasRootCause ? "root-cause class" : "",
        !hasTest ? "regression test" : "",
        !hasGuard ? "AR-xxx / CI guard" : "",
      ].filter(Boolean);
      findings.push({
        rule: "audit-anti-repeat-section",
        path,
        line: lineLocator(source)(heading.index),
        message: `AR-103: '## Anti-Repeat Prevention' is missing concrete proof for: ${missing.join(", ")}.`,
        text: heading[0].trim(),
      });
    }
  }
  return findings;
}

export const ar097Ar103Rules = [
  dockerfileNodeHeapFloor,
  cutoverProbeOriginVerify,
  spendingCurrencyAndBannerContract,
  workflowUsesShaAndAllowlist,
  auditAntiRepeatSection,
];
