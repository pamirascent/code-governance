// Source-pattern guardrails: copied shared primitives, scanner patterns, suppressions, argv, skipped tests, ESLint overrides, and CI curl bearer guards.
import { dependencyFields, isRecord, readJsonc } from "./dependency-rules.js";
import {
  alwaysExcluded,
  matches,
  scanLines,
  skillCopies,
  sourceGlob,
  testGlobs,
} from "./shared.js";
import {
  commentsOf,
  lineLocator,
  severityLocations,
  skippedTestLines,
} from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./shared.js").Rule} Rule */

/** @param {RepoFiles} repo */
function usesTestManagement(repo) {
  if (!repo.paths.includes("package.json")) return false;
  const pkg = readJsonc(repo, "package.json");
  if (!isRecord(pkg)) return false;
  if (pkg.name === "@buildproveship/test-management") return true;
  return dependencyFields.some((field) => {
    const deps = pkg[field];
    return isRecord(deps) && "@buildproveship/test-management" in deps;
  });
}

/**
 * TM-06, TM-07, TM-16, TM-18, TDM-06, TDM-07, TDM-21, RPT-11: code that belongs to a shared package.
 *
 * @type {Rule}
 */
function copiedCode(repo) {
  const findings = scanLines(repo, sourceGlob, [
    {
      rule: "copied-schema-primitive",
      pattern: /A-Za-z0-9\]\[A-Za-z0-9\._:-\]/,
      message:
        "re-declared reference regex: import it from @buildproveship/test-management/schema/v1",
    },
    {
      rule: "copied-canonical-digest",
      pattern:
        /\b(?:function\s*\*?\s*|(?:const|let|var)\s+)(?:canonical(?:ize|Json|JSON|Stringify|Digest)?|stableStringify|sortedStringify)\b\s*[=(<]/,
      message:
        "local canonical JSON/digest: import @buildproveship/test-management/canonical/v1 (or the RFC 8785 `canonicalize` package where test-management is not a dependency)",
    },
    {
      rule: "copied-jwt-verifier",
      pattern:
        /\b(?:jwtVerify|createRemoteJWKSet|createLocalJWKSet)\s*\(|(?:from\s+|require\()\s*["'](?:jsonwebtoken|jwks-rsa)["']|^\s*(?:import|from)\s+jwt\b|\bjwt\.decode\(/,
      message:
        "local JWT verification: use the verifier from @buildproveship/test-management/identity/v1",
    },
    {
      rule: "hand-written-archive-parser",
      pattern:
        /\b(?:inflateRaw(?:Sync)?|createInflateRaw)\s*\(|\b0x(?:0?4034b50|0?8074b50|504b0304|504b0708)\b|(?:\\x50\\x4b|PK)\\x03\\x04/i,
      message:
        "hand-written ZIP parsing (raw inflate or a local-file-header signature): use a maintained library such as fflate or yauzl",
    },
    ...(usesTestManagement(repo)
      ? [
          {
            rule: "copied-schema-primitive",
            pattern: /\[(?:[0-9a-fA-F]|\\d|-){3,10}\]\{8\}-/,
            message:
              "hand-written UUID regex: import the uuid primitive from @buildproveship/test-management/schema/v1",
          },
          {
            rule: "copied-schema-primitive",
            pattern: /\[(?:[0-9a-fA-F]|\\d|-){3,10}\]\{64\}/,
            message:
              "hand-written SHA-256 digest regex: import the digest primitive from @buildproveship/test-management/schema/v1",
          },
        ]
      : []),
  ]);
  for (const path of repo.paths.filter((p) => matches(p, sourceGlob))) {
    const lines = repo.read(path).split("\n");
    const joined = lines.join("\n");
    const luminance = /0\.2126/.test(joined) && /0\.7152/.test(joined);
    const linearise =
      /0\.0392[18]|0\.04045/.test(joined) && /2\.4\b/.test(joined);
    if (luminance || linearise) {
      const index = lines.findIndex((l) =>
        luminance ? l.includes("0.2126") : /0\.0392[18]|0\.04045/.test(l),
      );
      findings.push({
        rule: "copied-wcag-contrast",
        path,
        line: index + 1,
        message:
          'hand-written WCAG luminance/contrast maths: use colorjs.io (Color.contrast(a, b, "WCAG21"))',
        text: lines[index] ?? "",
      });
    }
  }
  return findings;
}

const pythonTestGlobs = [
  "**/test_*.py",
  "**/*_test.py",
  "**/{test,tests,task-system-tests}/**/*.py",
];

/**
 * Scanner findings (SonarCloud review of ai-orchestrator, 20 Nov 2026): `assert` and literal `/tmp`.
 *
 * @type {Rule}
 */
function scannerPatterns(repo) {
  const notTest = (/** @type {Finding} */ f) =>
    !matches(f.path, testGlobs) && !matches(f.path, pythonTestGlobs);
  return [
    ...scanLines(repo, "**/*.py", [
      {
        rule: "runtime-assert",
        pattern: /^\s*assert\s/,
        message:
          "assert is not a runtime check (removed by python -O): `if not cond: raise SomeError(...)`",
      },
    ]),
    ...scanLines(repo, sourceGlob, [
      {
        rule: "hardcoded-tmp",
        pattern: /["']\/tmp(?:\/[^"']*)?["']/,
        message:
          "literal /tmp is publicly writable: use a private directory from tempfile.mkdtemp / fs.mkdtemp (or /var/empty when nothing is written)",
      },
    ]),
  ].filter(notTest);
}

/**
 * Nov 2026 audit: suppressions require a reason and `process.argv[<n>]` indexing is disallowed.
 *
 * @type {Rule}
 */
function suppressionsAndArgv(repo) {
  const jsGlob = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
  const directive =
    /^(eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error)(?![\w-])([\s\S]*)$/;
  /** @param {string} raw */
  const body = (raw) =>
    raw.startsWith("//") ? raw.slice(2) : raw.slice(2, -2).replace(/^\*+/, "");
  const directiveName = /eslint-disable|@ts-ignore|@ts-expect-error/;
  const explains = /\p{L}{3}/u;
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, jsGlob) && !matches(p, skillCopies),
  )) {
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    const lines = source.split("\n");
    const lineOf = lineLocator(source);
    const comments = directiveName.test(source) ? commentsOf(source, path) : [];
    const commentLines = new Set(
      comments.flatMap(({ index, raw }) => {
        const first = lineOf(index);
        const last = lineOf(index + raw.length);
        return Array.from({ length: last - first + 1 }, (_, i) => first + i);
      }),
    );
    for (const { index, raw } of comments) {
      const found = directive.exec(body(raw).trim());
      if (!found) continue;
      const rest = found[2] ?? "";
      const inline = found[1]?.startsWith("eslint")
        ? /--\s+[\s\S]*\p{L}{3}/u.test(rest)
        : explains.test(rest);
      const line = lineOf(index);
      const above = (lines[line - 2] ?? "").trim();
      const explained =
        commentLines.has(line - 1) &&
        /^(?:\/\/|\/\*|\*)/.test(above) &&
        !directive.test(body(above).trim()) &&
        explains.test(above);
      if (!inline && !explained) {
        findings.push({
          rule: "suppression-without-reason",
          path,
          line,
          message: `${found[1]} without a reason: fix the code, or say why (\`-- reason\` for eslint-disable, text after @ts-expect-error; replace @ts-ignore)`,
          text: raw,
        });
      }
    }
    for (const match of source.matchAll(/\bprocess\.argv\s*\[\s*\d+\s*\]/g)) {
      const line = lineOf(match.index);
      findings.push({
        rule: "argv-index",
        path,
        line,
        message:
          "process.argv[<n>] indexing: parse arguments with node:util parseArgs (or commander / yargs)",
        text: lines[line - 1] ?? "",
      });
    }
  }
  return findings;
}

/** @type {Rule} */
function skippedTests(repo) {
  return repo.paths
    .filter((path) => matches(path, testGlobs) && !matches(path, skillCopies))
    .flatMap((path) => {
      const source = repo.read(path);
      const lines = source.split(/\r\n|[\r\n\u2028\u2029]/);
      return skippedTestLines(source, path).map((line) => ({
        rule: "skipped-test",
        path,
        line,
        text: lines[line - 1] ?? "",
        message:
          "skipped test: fix it or delete it; a conditional skip needs an allowlist entry with the reason",
      }));
    });
}

/** @type {Rule} */
function eslintConfigOverrides(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/eslint.config.{js,mjs,cjs,ts,mts,cts}"),
  )) {
    const source = repo.read(path);
    const lines = source.split(/\r\n|[\r\n\u2028\u2029]/);
    const { ranges, commentLines } = severityLocations(source, path);
    const reported = new Set();
    for (const { start, end } of ranges) {
      if (reported.has(start)) continue;
      let explained = [...commentLines].some(
        (line) => line >= start && line <= end,
      );
      for (let back = start - 1; !explained && back > 0; back -= 1) {
        const previous = (lines[back - 1] ?? "").trim();
        if (commentLines.has(back) && /^(?:\/\/|\/\*|\*)/.test(previous)) {
          explained = true;
          break;
        }
        if (
          previous !== "" &&
          !ranges.some((range) => back >= range.start && back <= range.end)
        )
          break;
      }
      if (explained) continue;
      reported.add(start);
      findings.push({
        rule: "eslint-rule-off-without-reason",
        path,
        line: start,
        message:
          "a rule is turned off or down without a comment: fix the code, or say why on the line above",
        text: lines[start - 1] ?? "",
      });
    }
  }
  return findings;
}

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
const curlValueFlags = new Set([
  "-H",
  "--header",
  "-o",
  "--output",
  "-d",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-urlencode",
  "-F",
  "--form",
  "-X",
  "--request",
  "--proto",
  "--proto-redir",
  "--max-time",
  "-m",
  "--connect-timeout",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "-w",
  "--write-out",
  "-u",
  "--user",
  "-A",
  "--user-agent",
  "-b",
  "--cookie",
  "-c",
  "--cookie-jar",
  "--resolve",
  "--cacert",
  "--cert",
  "--key",
  "--config",
  "-K",
  "-e",
  "--referer",
  "-T",
  "--upload-file",
  "--connect-to",
  "-x",
  "--proxy",
]);
const pinnedHttpsHost =
  /https:\/\/(?:\(?[A-Za-z0-9\\_-]+(?:\.[A-Za-z0-9\\_-]+)+|localhost\b|127\\?\.0\\?\.0\\?\.1\b)/i;
const pinningValidationSyntax =
  /\b(?:case|if|elif|grep|test|startsWith|ALLOWED|PINNED)\b|=~|\[{1,2}\s/;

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

/**
 * RRDPLAT-608: CI scripts (`Jenkinsfile*`, `.sh`, workflows) sending `Authorization: Bearer` to parameter-controlled
 * `curl` URLs must pass `--disable --globoff` and validate against a pinned HTTPS host.
 *
 * @type {Rule}
 */
function ciCurlUnpinnedBearer(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, ciScriptGlobs) && !matches(p, ciCurlExcludedGlobs),
  )) {
    const source = repo.read(path).replace(/\r\n|\r/g, "\n");
    if (
      !/\bcurl\b/.test(source) ||
      !/Authorization\s*:\s*Bearer\b/i.test(source)
    )
      continue;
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
    let inCase = false;
    let hasPinnedHostCheck = false;
    for (const { text } of logicalLines) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed)) continue;
      if (/^case\b/.test(trimmed)) inCase = true;
      if (
        !/\bcurl\b/.test(trimmed) &&
        pinnedHttpsHost.test(trimmed) &&
        (inCase || pinningValidationSyntax.test(trimmed))
      ) {
        hasPinnedHostCheck = true;
        break;
      }
      if (/^esac\b/.test(trimmed)) inCase = false;
    }
    for (const { line, text } of logicalLines) {
      const trimmed = text.trim();
      if (!trimmed || /^(?:#|\/\/)/.test(trimmed) || !/\bcurl\b/.test(trimmed))
        continue;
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
        if (!urls.some(isParameterizedOrigin)) continue;
        if (hasDisable && hasGloboff && hasPinnedHostCheck) continue;
        findings.push({
          rule: "ci-curl-unpinned-bearer",
          path,
          line,
          message:
            "curl sends Authorization: Bearer to a parameter-controlled URL without `--disable --globoff` and pinned HTTPS host validation",
          text: cmd.slice(0, 120),
        });
      }
    }
  }
  return findings;
}

export const codePatternRules = [
  copiedCode,
  scannerPatterns,
  suppressionsAndArgv,
  skippedTests,
  eslintConfigOverrides,
  ciCurlUnpinnedBearer,
];
