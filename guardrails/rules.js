// Static rules of buildproveship-guardrails. Each rule names the 18 Nov 2026 review findings it prevents; the skill
// (skills/buildproveship-code-quality/SKILL.md) explains the fix. Every rule is a pure function of the repo's files.
import {
  parse as parseJsonc,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
import { minimatch } from "minimatch";
import { posix } from "node:path";
import { ciRules } from "./ci-rules.js";
import { designSystemBypass } from "./design-system.js";
import {
  lockfileNonRegistryMessage,
  pnpmDependencySourceFindings,
  pnpmUnpublishedInternalFindings,
} from "./pnpm-lock-rules.js";
import {
  commentsOf,
  lineLocator,
  severityLocations,
  skippedTestLines,
} from "./syntax.js";

/**
 * @typedef {object} Finding
 * @property {string} rule
 * @property {string} path repo-relative, forward slashes
 * @property {number} line 1-based; 0 when the finding is about the whole file
 * @property {"warning"} [severity] printed but never fails the check; for a rule in its warn-only first release
 * @property {string} message
 * @property {string} [text] the offending line, used by allowlist `match`
 */

/**
 * @typedef {object} RepoFiles
 * @property {string[]} paths every tracked or unignored file, repo-relative
 * @property {string[]} tracked every path in the git index, repo-relative (not filtered by the working tree)
 * @property {(path: string) => string} read
 */

/** @typedef {import("./index.js").GuardrailsConfig} GuardrailsConfig */

/** @typedef {(repo: RepoFiles, config: GuardrailsConfig) => Finding[]} Rule */

export const sourceGlob = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,py}";
export const testGlobs = [
  "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
  "**/{test,tests,__tests__,e2e}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
];

/** Paths no rule scans: dependencies and build output. */
export const alwaysExcluded = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.build/**",
  "**/coverage/**",
  "**/.venv/**",
  "**/__pycache__/**",
];

/** The skill's own text names every marker it forbids; skill-drift checks it instead. */
export const skillCopies = [
  "skills/releaseready-{code-quality,design-guardrails}/**",
  ".claude/skills/releaseready-{code-quality,design-guardrails}/**",
  "skills/buildproveship-code-quality/**",
  ".claude/skills/buildproveship-code-quality/**",
  ".claude/hooks/no-bypass.js",
];

/**
 * @param {string} path
 * @param {string | string[]} globs
 */
export function matches(path, globs) {
  return (Array.isArray(globs) ? globs : [globs]).some((glob) =>
    minimatch(path, glob, { dot: true }),
  );
}

/**
 * Report each line of every file under `globs` that matches one of `patterns`.
 *
 * @param {RepoFiles} repo
 * @param {string | string[]} globs
 * @param {{ rule: string; pattern: RegExp; message: string; maxLineLength?: number }[]} patterns `maxLineLength`: lines
 *   longer than this are not tested (a pattern with several `[^\n]*` backtracks cubically on a generated 35,000-character line)
 * @returns {Finding[]}
 */
export function scanLines(repo, globs, patterns) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, globs) && !matches(p, skillCopies),
  )) {
    const lines = repo.read(path).split("\n");
    lines.forEach((text, index) => {
      for (const { rule, pattern, message, maxLineLength } of patterns) {
        if (maxLineLength !== undefined && text.length > maxLineLength)
          continue;
        if (pattern.test(text)) {
          findings.push({ rule, path, line: index + 1, message, text });
        }
      }
    });
  }
  return findings;
}

/**
 * @param {RepoFiles} repo
 * @param {string} path
 * @returns {unknown}
 */
function readJsonc(repo, path) {
  /** @type {import("jsonc-parser").ParseError[]} */
  const errors = [];
  const value = /** @type {unknown} */ (
    parseJsonc(repo.read(path), errors, { allowTrailingComma: true })
  );
  if (errors.length > 0) {
    const codes = errors.map((e) => printParseErrorCode(e.error)).join(", ");
    throw new Error(`${path}: cannot parse (${codes})`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Locate a JSON property by its full path using the existing JSONC parser, not a text match against another key.
 *
 * @param {RepoFiles} repo
 * @param {string} path
 * @param {string[]} trail
 */
function lineOf(repo, path, trail) {
  const source = repo.read(path);
  let node = parseTree(source, [], { allowTrailingComma: true });
  // JSONC value parsing keeps the last duplicate key; locate that same property in its syntax tree.
  for (const segment of trail) {
    node = node?.children?.findLast(
      (child) => child.children?.[0]?.value === segment,
    )?.children?.[1];
  }
  const key = node?.parent?.children?.[0];
  return key ? lineLocator(source)(key.offset) : 0;
}

const internalCaretSpec = /^\^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
];

/** Version specs that do not come from a registry. */
const nonRegistrySpec = [
  /^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:)/,
  /^https?:/,
  /^(?:file|link|portal):/,
  /\.(?:tgz|tar\.gz|tar)$/,
  /#[0-9a-f]{7,40}$/,
  /^[\w.-]+\/[\w.-]+(?:#.*)?$/, // GitHub shorthand owner/repo
];

/**
 * @param {unknown} node
 * @param {string[]} trail
 * @returns {Generator<[string[], string]>}
 */
function* specs(node, trail) {
  if (typeof node === "string") {
    yield [trail, node];
  } else if (isRecord(node)) {
    for (const [key, value] of Object.entries(node)) {
      yield* specs(value, [...trail, key]);
    }
  }
}

/**
 * RR-14, RR-15, FUI-04, TDM-11, TDM-12, UPF-16, RPT-15: dependencies come from the registry, internal ones as `^`.
 *
 * @type {Rule}
 */
function dependencySource(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const pkg = readJsonc(repo, path);
    if (!isRecord(pkg)) continue;
    for (const field of dependencyFields) {
      for (const [trail, spec] of specs(pkg[field], [])) {
        const leaf = trail.at(-1) ?? "";
        const name = leaf === "." ? (trail.at(-2) ?? "") : leaf;
        const where = `${field}.${trail.join(".")}`;
        if (
          nonRegistrySpec.some((re) => re.test(spec)) ||
          (!name.startsWith("@buildproveship/") &&
            localDirectorySpec.test(spec))
        ) {
          findings.push({
            rule: "dependency-source",
            path,
            line: lineOf(repo, path, [field, ...trail]),
            message: `${where} is "${spec}": depend on a published registry version (^x.y.z), not a git, SHA, tarball or file source`,
            text: `${name}: ${spec}`,
          });
        } else if (
          name.startsWith("@buildproveship/") &&
          field !== "overrides" &&
          !spec.startsWith("npm:") &&
          !internalCaretSpec.test(spec)
        ) {
          findings.push({
            rule: "dependency-source",
            path,
            line: lineOf(repo, path, [field, ...trail]),
            message: `${where} is "${spec}": internal packages are depended on as a caret range (^x.y.z)`,
            text: `${name}: ${spec}`,
          });
        }
      }
    }
  }
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/package-lock.json"),
  )) {
    repo
      .read(path)
      .split("\n")
      .forEach((text, index) => {
        if (
          /"resolved":\s*"(?:git\+|git:|file:|https?:\/\/codeload)/.test(text)
        ) {
          findings.push({
            rule: "dependency-source",
            path,
            line: index + 1,
            message: lockfileNonRegistryMessage,
            text,
          });
        }
      });
  }
  findings.push(...pnpmDependencySourceFindings(repo));
  return findings;
}

const internalScope = "@buildproveship/";

/** Local folder specs (`../x`, `./x`, `/x`, `~/x`) and specs that point into build output (`…/dist`, `…/build`). */
const localDirectorySpec =
  /^(?:\.{1,2}(?:[\\/]|$)|~\/|\/|[a-z]:[\\/]|\\\\|[^:@\s]+[\\/])/i;
const localOrBuildSpec = [localDirectorySpec, /(?:^|\/)(?:dist|build)(?:\/|$)/];

/** Lockfile `resolved` hosts that serve release or source tarballs, not a package registry. */
const tarballHosts =
  /^https:\/\/(?:github\.com|codeload\.github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com)\//;

/**
 * The package an `npm:` alias installs and the spec it installs it at, or the key and spec themselves.
 *
 * @param {string} name
 * @param {string} spec
 */
function aliasTarget(name, spec) {
  const alias = /^npm:((?:@[^/@]+\/)?[^@]+)(?:@(.*))?$/.exec(spec);
  return alias
    ? { name: alias[1] ?? name, spec: alias[2] || "*" }
    : { name, spec };
}

/**
 * Whether a lockfile `link: true` target, resolved against the lockfile's own folder, leaves the repository or points
 * into a dist/ or build/ folder. Links to workspace members inside the repository pass.
 *
 * @param {string} lockfilePath repository-relative path of the lockfile
 * @param {string} resolved the entry's `resolved` value
 */
function linkLeavesRepoOrIsBuildOutput(lockfilePath, resolved) {
  if (resolved.startsWith("/") || resolved.startsWith("~")) return true;
  const target = posix.normalize(
    posix.join(posix.dirname(lockfilePath), resolved),
  );
  return (
    target === ".." ||
    target.startsWith("../") ||
    /(?:^|\/)(?:dist|build)(?:\/|$)/.test(target)
  );
}

/**
 * Nov 2026 review: `@buildproveship/*` installed from somewhere other than the registry, in the places
 * `dependency-source` does not look: an `npm:` alias, an `overrides` entry, and lockfile entries that link a local or
 * build-output folder or resolve to a release tarball. Specs `dependency-source` reports are not reported twice.
 *
 * @type {Rule}
 */
function unpublishedInternalDependency(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const pkg = readJsonc(repo, path);
    if (!isRecord(pkg)) continue;
    for (const field of dependencyFields) {
      for (const [trail, spec] of specs(pkg[field], [])) {
        // A nested override keyed "." overrides its parent selector, so the parent is the package's identity.
        const leaf = trail.at(-1) ?? "";
        const key = leaf === "." ? (trail.at(-2) ?? "") : leaf;
        const target = aliasTarget(key, spec);
        // Either side of an alias can name the internal package: "@buildproveship/a": "npm:external@..." too.
        const internalName = key.startsWith(internalScope) ? key : target.name;
        // dependency-source reports every non-registry spec, and every non-caret @buildproveship/* key outside overrides.
        const reportedElsewhere =
          nonRegistrySpec.some((re) => re.test(spec)) ||
          (key.startsWith(internalScope) &&
            field !== "overrides" &&
            !spec.startsWith("npm:"));
        if (
          internalName.startsWith(internalScope) &&
          !reportedElsewhere &&
          ([...nonRegistrySpec, ...localOrBuildSpec].some((re) =>
            re.test(target.spec),
          ) ||
            (field !== "overrides" &&
              spec.startsWith("npm:") &&
              !internalCaretSpec.test(target.spec)))
        ) {
          findings.push({
            rule: "unpublished-internal-dependency",
            path,
            line: lineOf(repo, path, [field, ...trail]),
            message: `${field}.${trail.join(".")} is "${spec}": install ${internalName} from the registry as ^x.y.z, not an unversioned alias, non-caret range, git, tarball, or local or build-output folder`,
            text: `${key}: ${spec}`,
          });
        }
      }
    }
  }
  for (const path of repo.paths.filter((p) =>
    matches(p, "**/package-lock.json"),
  )) {
    const lock = readJsonc(repo, path);
    const packages = isRecord(lock) ? lock.packages : undefined;
    if (!isRecord(packages)) continue;
    for (const [key, entry] of Object.entries(packages)) {
      if (!/(?:^|\/)node_modules\/@buildproveship\/[^/]+$/.test(key)) continue;
      if (!isRecord(entry) || typeof entry.resolved !== "string") continue;
      const resolved = entry.resolved;
      // A link inside the repo is a workspace member; dependency-source already reports git and file: sources.
      const bad =
        entry.link === true
          ? linkLeavesRepoOrIsBuildOutput(path, resolved)
          : !/^(?:git\+|git:|file:|https?:\/\/codeload)/.test(resolved) &&
            (!resolved.startsWith("https://") || tarballHosts.test(resolved));
      if (bad) {
        findings.push({
          rule: "unpublished-internal-dependency",
          path,
          line: lineOf(repo, path, ["packages", key]),
          message: `${key} resolves to "${resolved}": install it from the registry, not a ${entry.link === true ? "linked local folder" : "release tarball or local file"}`,
          text: `${key}: ${resolved}`,
        });
      }
    }
  }
  findings.push(
    ...pnpmUnpublishedInternalFindings(repo, {
      internalScope,
      tarballHosts,
      linkLeavesRepoOrIsBuildOutput,
    }),
  );
  return findings;
}

const strictFamily = [
  "strict",
  "noImplicitAny",
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "noImplicitThis",
  "alwaysStrict",
  "useUnknownInCatchVariables",
];

/**
 * RR-14, RPT-08, UPF-14 (paths into private build output) and standard 2 (strictness turned off).
 *
 * @type {Rule}
 */
function tsconfig(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) =>
    matches(p, ["**/tsconfig*.json", "**/jsconfig*.json"]),
  )) {
    const config = readJsonc(repo, path);
    const options = isRecord(config) ? config.compilerOptions : undefined;
    if (!isRecord(options)) continue;
    const paths = options.paths;
    if (isRecord(paths)) {
      for (const [alias, targets] of Object.entries(paths)) {
        for (const target of Array.isArray(targets) ? targets : []) {
          if (
            typeof target === "string" &&
            /(?:^|\/)(?:dist|node_modules)(?:\/|$)/.test(target)
          ) {
            findings.push({
              rule: "tsconfig-private-path",
              path,
              line: lineOf(repo, path, ["compilerOptions", "paths", alias]),
              message: `paths "${alias}" → "${target}": import the package's published export instead of aliasing into dist/ or node_modules`,
              text: `${alias}: ${target}`,
            });
          }
        }
      }
    }
    for (const option of strictFamily) {
      if (options[option] === false) {
        findings.push({
          rule: "tsconfig-not-strict",
          path,
          line: lineOf(repo, path, ["compilerOptions", option]),
          message: `${option} is false: fix the type errors instead of turning strictness off`,
          text: option,
        });
      }
    }
  }
  return findings;
}

const buildInNodeModules = [
  /--prefix[= ]\S*node_modules/,
  /\bcd\s+\S*node_modules/,
  /(?:\s-p|--project)[= ]\S*node_modules/,
  /\b(?:tsc|npm\s+run\s+build|npm\s+install)\b[^&|;]*node_modules\/(?!\.bin\/)/,
];

/**
 * TDM-11, RPT-15, TM-21: never build a dependency inside node_modules.
 *
 * @type {Rule}
 */
function buildInDependency(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const pkg = readJsonc(repo, path);
    const scripts = isRecord(pkg) ? pkg.scripts : undefined;
    if (!isRecord(scripts)) continue;
    for (const [name, script] of Object.entries(scripts)) {
      if (
        typeof script === "string" &&
        buildInNodeModules.some((re) => re.test(script))
      ) {
        findings.push({
          rule: "build-in-node-modules",
          path,
          line: lineOf(repo, path, ["scripts", name]),
          message: `script "${name}" builds inside node_modules: consume the dependency's published build`,
          text: `${name}: ${script}`,
        });
      }
    }
  }
  return findings;
}

/**
 * True when the repo is test-management or depends on it, so its schema primitives can be imported.
 *
 * @param {RepoFiles} repo
 */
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
    // UUID and digest regexes are generic; they are copies only where the shared primitive is available.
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
  // Hand-written WCAG relative luminance: the sRGB coefficients appear together.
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
 * Scanner findings (SonarCloud review of ai-orchestrator, 20 Nov 2026): patterns an agent keeps reintroducing.
 * `assert` vanishes under `python -O` and is not error handling; a literal `/tmp` is a publicly writable directory.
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
 * Nov 2026 audit: a suppression or a hand-indexed `process.argv` keeps coming back.
 * A suppression is fine with a reason (`-- why` for ESLint, text after `@ts-expect-error`, or a comment on the line above).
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
    // Every JS/TS line terminator (CRLF, CR, U+2028, U+2029) becomes LF, so line numbers match countSourceLines.
    const source = repo.read(path).replace(/\r\n|[\r\u2028\u2029]/g, "\n");
    const lines = source.split("\n");
    const lineOf = lineLocator(source);
    // Parsing builds a whole syntax tree, so only files that can hold a directive are parsed (RRDSCRUM-948: parsing
    // all ~2,800 buildproveship files left that many trees for the GC and peaked guardrails at 1.5 GB).
    const comments = directiveName.test(source) ? commentsOf(source, path) : [];
    // Every line a comment covers, found once per file (not once per comment per directive).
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

/**
 * Standard 2: skipped tests hide failures. Focused (.only) tests are caught by ESLint (no-only-tests).
 *
 * @type {Rule}
 */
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

/**
 * Standard 2: a rule turned off in the repo's ESLint config needs a comment saying why (UA2-06, UPF-03).
 *
 * @type {Rule}
 */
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

const months =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

/**
 * Standard 7: TDM-20, RPT-17, TM-26, OBS-17. READMEs describe the code today; history goes elsewhere.
 *
 * @type {Rule}
 */
function readmeHistory(repo) {
  return scanLines(
    repo,
    ["**/README.md", "**/readme.md"],
    [
      {
        rule: "readme-dated-history",
        pattern: new RegExp(
          `^#{1,6} .*(?:\\b20\\d\\d-\\d\\d-\\d\\d\\b|\\b\\d{1,2} ${months} 20\\d\\d\\b|\\b${months} 20\\d\\d\\b)|^\\s*(?:\\*\\*)?(?:status|as of)\\b[^\\n]{0,60}\\b(?:20\\d\\d-\\d\\d-\\d\\d|\\d{1,2} ${months} 20\\d\\d)`,
          "i",
        ),
        message:
          "dated status or history in a README: move it to CHANGELOG.md or docs/history/",
      },
      {
        rule: "readme-dated-history",
        pattern: /^#{1,6} .*\b(?:RRD|BPS)[A-Z]*-\d+\b/,
        message:
          "ticket heading in a README: move ticket history to CHANGELOG.md or docs/history/ and name the section for what the code does",
      },
    ],
  );
}

/**
 * Paths that record history: the old product name is part of the record and stays (owner ruling, 23 Nov 2026).
 * Changelogs, decision records, review findings, approval records and `docs/history/` are history, not current docs.
 */
const brandHistoryPaths = [
  "**/CHANGELOG.md",
  "**/LICENSE*",
  "**/docs/history/**",
  "**/docs/decisions/**",
  "**/docs/findings/**",
  "**/docs/design/approvals.*",
  "**/docs/design/*-record.md",
  "**/docs/design/*-drafts.md",
  "**/_review/**",
];

/** A line that says it is history, or states the rename itself, may name the old product. */
const brandHistoryLine = /formerly|renamed|rebrand|\(history\)|previously/i;

/**
 * The 23 Nov 2026 rebrand: the product is BuildProveShip. New "ReleaseReady" in Markdown docs outside history fails.
 * Lowercase identifiers (`buildproveship-guardrails`, the `buildproveship()` ESLint helper) are tool names, not the brand.
 * Inline code, fenced code blocks and URLs are not prose: they quote identifiers, paths and links that the code or
 * org-reference changes rename.
 *
 * @type {Rule}
 */
function oldBrand(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, ["**/*.md", "**/*.mdx"]) &&
      !matches(p, brandHistoryPaths) &&
      !matches(p, skillCopies),
  )) {
    /** @type {string | undefined} */
    let fence;
    repo
      .read(path)
      .split(/\r\n|\r|\n/)
      .forEach((text, index) => {
        // CommonMark fences close only with the same character and at least the opening length.
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
        const run = marker?.[1];
        const info = marker?.[2] ?? "";
        if (fence) {
          if (
            run?.[0] === fence[0] &&
            run.length >= fence.length &&
            !info.trim()
          )
            fence = undefined;
          return;
        }
        if (run && (run[0] !== "`" || !info.includes("`"))) {
          fence = run;
          return;
        }
        const prose = text
          .replace(/`[^`]*`/g, "")
          .replace(/https?:\/\/\S+/g, "");
        if (/Release[ -]?Ready/.test(prose) && !brandHistoryLine.test(text)) {
          findings.push({
            rule: "old-brand",
            path,
            line: index + 1,
            message:
              'the product is now "BuildProveShip": rename it, or mark a history line "formerly ReleaseReady" (history files are exempt)',
            text,
          });
        }
      });
  }
  return findings;
}

/**
 * macOS rewrites a tracked .DS_Store and dirties every checkout. Checks the git index (`git ls-files`), not the
 * working tree: an ignored or untracked .DS_Store is harmless, a tracked one is the problem.
 *
 * @type {Rule}
 */
function trackedDsStore(repo) {
  return repo.tracked
    .filter((path) => path.split("/").pop() === ".DS_Store")
    .map((path) => ({
      rule: "tracked-ds-store",
      path,
      line: 0,
      message:
        "tracked .DS_Store: run `git rm --cached` on it and add .DS_Store to .gitignore",
    }));
}

const buildOutputDirs = new Set(["dist", "build"]);

/**
 * Nov 2026 review: committed build output goes stale against its source and hides what was really released. One
 * finding per tracked `dist/` or `build/` folder (the outermost one), from the git index like `tracked-ds-store`.
 *
 * @type {Rule}
 */
function trackedBuildOutput(repo) {
  /** @type {Map<string, number>} */
  const folders = new Map();
  for (const path of repo.tracked) {
    const parts = path.split("/");
    const index = parts.findIndex(
      (part, i) => i < parts.length - 1 && buildOutputDirs.has(part),
    );
    if (index === -1 || parts.slice(0, index).includes("node_modules"))
      continue;
    const folder = parts.slice(0, index + 1).join("/");
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  return [...folders].map(([folder, count]) => ({
    rule: "tracked-build-output",
    path: folder,
    line: 0,
    message: `${String(count)} tracked file(s) under ${folder}/: build output comes from the build, so run \`git rm -r --cached ${folder}\` and add it to .gitignore`,
    text: folder,
  }));
}

/** Lines one source file may have when the repo sets no limit; a higher repo limit needs a reason. */
const defaultMaxLines = 1000;

/** Generated sources the line limit and jscpd never count; a repo adds its own in `fileLength.generated`, each with a reason. */
const defaultGeneratedGlobs = [
  "**/generated/**",
  "**/__generated__/**",
  "**/generated.*",
  "**/*.generated.*",
  "**/*.gen.*",
  "**/*.min.{js,mjs,cjs}",
];

/**
 * Lines in a source file, counting every line terminator the file's language recognises: CRLF, CR and LF everywhere,
 * plus U+2028 and U+2029 in JavaScript and TypeScript. A final terminator does not start a new line.
 *
 * @param {string} path
 * @param {string} text
 */
function countSourceLines(path, text) {
  if (text === "") return 0;
  const js = /\.[cm]?[jt]sx?$/.test(path);
  const terminator = js ? /\r\n|[\n\r\u2028\u2029]/ : /\r\n|[\n\r]/;
  const trailing = js ? /(?:\r\n|[\n\r\u2028\u2029])$/ : /(?:\r\n|[\n\r])$/;
  return text.replace(trailing, "").split(terminator).length;
}

/**
 * Globs of generated sources: the built-in ones plus the repo's `fileLength.generated` entries.
 *
 * @param {{ fileLength?: { generated?: { path: string }[] } }} config
 */
export function generatedGlobs(config) {
  return [
    ...defaultGeneratedGlobs,
    ...(config.fileLength?.generated ?? []).map((entry) => entry.path),
  ];
}

/**
 * Nov 2026 review: files over ~1,000 lines mix responsibilities and defeat review. Generated files do not count.
 *
 * @type {Rule}
 */
function oversizedSourceFile(repo, config) {
  const maxLines = config.fileLength?.maxLines ?? defaultMaxLines;
  const generated = generatedGlobs(config);
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) =>
      matches(p, sourceGlob) &&
      !matches(p, generated) &&
      !matches(p, skillCopies),
  )) {
    const text = repo.read(path);
    const lines = countSourceLines(path, text);
    if (lines > maxLines) {
      findings.push({
        rule: "oversized-source-file",
        path,
        line: maxLines + 1,
        message: `${String(lines)} lines, over the ${String(maxLines)}-line limit: split it by responsibility (a generated file goes in fileLength.generated with a reason)`,
      });
    }
  }
  return findings;
}

/** Every static rule, in report order. */
export const rules = [
  dependencySource,
  unpublishedInternalDependency,
  tsconfig,
  ...ciRules,
  buildInDependency,
  copiedCode,
  scannerPatterns,
  suppressionsAndArgv,
  skippedTests,
  eslintConfigOverrides,
  readmeHistory,
  oldBrand,
  trackedDsStore,
  trackedBuildOutput,
  oversizedSourceFile,
  designSystemBypass,
];
