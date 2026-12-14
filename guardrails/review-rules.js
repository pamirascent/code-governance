// Rules from the 28 Nov 2026 review (RRDPLAT-165) and anti-repeat runtime/config guards (RRDPLAT-608).
// Each rule names its class; the skill explains the fix.
import { posix } from "node:path";
import { unboundedMapSetLocations } from "./anti-repeat-syntax.js";
import { nonAtomicConfigWriteLocations } from "./atomic-write-syntax.js";
import { isRecord } from "./dependency-rules.js";
import { lineLocator, longStringLiterals } from "./syntax.js";
import {
  alwaysExcluded,
  generatedGlobs,
  matches,
  skillCopies,
  testGlobs,
} from "./shared.js";
import {
  packages,
  runnerConfigNames,
  unrunTestFile,
} from "./unrun-test-rule.js";

/** @typedef {import("./shared.js").Rule} Rule */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./shared.js").Finding} Finding */

const jsSource = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const fixtureGlobs = [
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/testdata/**",
  "**/*.d.ts",
];
const historyGlobs = ["**/CHANGELOG*.md", "**/docs/history/**"];
/** Templates are copied into other repos, so their links resolve there, not here. */
const templateGlobs = ["**/templates/**"];

// ---------------------------------------------------------------------------------------------------------------
// P1: a `--check` flag that is parsed but not honoured.

const checkFlag =
  /["'`]--check(?:["'`=]|\s)|\bcheck\s*:\s*\{\s*type\s*:\s*["']boolean/;
const fileWrite =
  /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|rmSync|rm|unlinkSync|unlink|renameSync|rename|copyFileSync|copyFile|cpSync|cp|mkdirSync|mkdir)\s*\(/;

/**
 * P1: a script that takes `--check` and writes files needs a test that runs it with `--check` and proves it wrote
 * nothing; `sync-site-css.mjs --check` rewrote the copies it was meant to compare.
 *
 * @type {Rule}
 */
function checkModeUntested(repo) {
  const tests = repo.paths.filter(
    (p) => matches(p, testGlobs) && !matches(p, skillCopies),
  );
  return repo.paths
    .filter(
      (p) =>
        matches(p, jsSource) &&
        !matches(p, [...testGlobs, ...skillCopies, ...fixtureGlobs]),
    )
    .flatMap((path) => {
      const text = repo.read(path);
      const flag = checkFlag.exec(text);
      if (!flag || !fileWrite.test(text)) return [];
      const name = posix.basename(path).replace(/\.[^.]+$/, "");
      const tested = tests.some((test) => {
        const body = repo.read(test);
        return body.includes(name) && body.includes("--check");
      });
      if (tested) return [];
      return [
        {
          rule: "check-mode-untested",
          path,
          line: lineLocator(text)(flag.index),
          message: `takes --check and writes files, but no test runs ${name} with --check: add one that proves check mode writes nothing`,
        },
      ];
    });
}

// ---------------------------------------------------------------------------------------------------------------
// P11 lives in unrun-test-rule.js.
// P12: a script that reads build output but does not build first.

const consumesOutput =
  /\bplaywright\s+test\b|\bvitest\b|\bjest\b|(?:^|\s)--test(?:\s|$)|\bcucumber-js\b|\b(?:vite|astro)\s+preview\b|\bhttp-server\b|(?:^|\s)(?:npx\s+)?serve\s/;
const readsOutput =
  /\b(?:vite|astro)\s+preview\b|(?:^|[\s"'=])(?:\.\/)?(?:[\w.-]+\/)*(?:dist|build|\.build)(?:\/|(?=[\s"']|$))/;
const runsBuild =
  /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:-s\s+|--silent\s+)?[\w:-]*build[\w:-]*\b|\b(?:vite|astro|next|tsup|rollup|esbuild|webpack)\s+build\b|\btsc\b(?![^&;|]*--noEmit)/;

/**
 * @param {Record<string, string>} scripts
 * @param {string} name
 * @param {Set<string>} [seen]
 * @returns {boolean} whether the script, its `pre` script or a script it runs builds
 */
function builds(scripts, name, seen = new Set()) {
  if (seen.has(name)) return false;
  seen.add(name);
  const command = scripts[name] ?? "";
  if (runsBuild.test(command) || runsBuild.test(scripts[`pre${name}`] ?? ""))
    return true;
  return [
    ...command.matchAll(/\b(?:npm|pnpm)\s+run\s+(?:-s\s+)?([\w:.-]+)/g),
  ].some((m) => builds(scripts, m[1] ?? "", seen));
}

/**
 * P12: an npm script that runs a test runner, browser or preview server over `dist/`/`build/` output (directly or
 * through its Playwright `webServer`) builds first; `test:marketing:browser` served stale or missing pages.
 *
 * @type {Rule}
 */
function buildPrerequisite(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const { path, dir, scripts } of packages(repo)) {
    const webServerReadsOutput = repo.paths
      .filter(
        (p) =>
          posix.dirname(p) === (dir || ".") &&
          matches(p, `**/${runnerConfigNames.playwright}`),
      )
      .some((config) =>
        [...repo.read(config).matchAll(/\bcommand\s*:\s*(["'`])([^"'`]+)\1/g)]
          .map((m) => m[2] ?? "")
          .some((command) => {
            const script = /\b(?:npm|pnpm)\s+run\s+([\w:.-]+)/.exec(
              command,
            )?.[1];
            const full = `${command} ${script === undefined ? "" : (scripts[script] ?? "")}`;
            return readsOutput.test(full) && !runsBuild.test(full);
          }),
      );
    const text = repo.read(path);
    for (const [name, command] of Object.entries(scripts)) {
      if (name.startsWith("pre") && Object.hasOwn(scripts, name.slice(3)))
        continue;
      if (!consumesOutput.test(command)) continue;
      const reads =
        readsOutput.test(command) ||
        (/\bplaywright\s+test\b/.test(command) && webServerReadsOutput);
      if (!reads || builds(scripts, name)) continue;
      const index = text.indexOf(`"${name}"`);
      findings.push({
        rule: "build-prerequisite",
        path,
        line: index === -1 ? 0 : lineLocator(text)(index),
        message: `script "${name}" runs tests or a server over build output but never builds: start it with the build (or a pre${name} script)`,
        text: name,
      });
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------------------------
// P13: one policy string written in several places.

/** Characters a string literal must exceed before a second copy is a finding. */
const maxRepeatedLiteral = 80;

/**
 * P13: a string literal over 80 characters appears once per repo (generated files and fixtures aside); the strict
 * CSP was written in both `strict-csp.config.ts` and `v8-csp.spec.ts`.
 *
 * @type {Rule}
 */
function duplicatedLongLiteral(repo, config) {
  const exempt = [...generatedGlobs(config), ...fixtureGlobs, ...skillCopies];
  /** @type {Map<string, { path: string; line: number }[]>} */
  const seen = new Map();
  for (const path of repo.paths.filter(
    (p) => matches(p, jsSource) && !matches(p, exempt),
  )) {
    for (const { text, line } of longStringLiterals(
      repo.read(path),
      path,
      maxRepeatedLiteral,
    )) {
      seen.set(text, [...(seen.get(text) ?? []), { path, line }]);
    }
  }
  return [...seen.entries()].flatMap(([text, places]) => {
    const [first, ...copies] = places;
    if (!first) return [];
    return copies.map(({ path, line }) => ({
      rule: "duplicated-long-literal",
      path,
      line,
      message: `this ${String(text.length)}-character string is also at ${first.path}:${String(first.line)}: define it once and import it`,
      text: text.slice(0, 60),
    }));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// P17, P18: docs that disagree with the code.

/** Mask fenced blocks and code spans with spaces, keeping offsets and line breaks. @param {string} markdown */
function maskCode(markdown) {
  return markdown.replace(/```[\s\S]*?```|`[^`\n]*`/g, (code) =>
    code.replace(/[^\n]/g, " "),
  );
}

/** Markdown outside history records, generated docs and skill copies. @param {RepoFiles} repo @param {import("./index.js").GuardrailsConfig} config */
function docs(repo, config) {
  return repo.paths.filter(
    (p) =>
      matches(p, "**/*.md") &&
      !matches(p, [
        ...historyGlobs,
        ...skillCopies,
        ...alwaysExcluded,
        ...generatedGlobs(config),
      ]),
  );
}

/**
 * P18: every relative link in Markdown (outside history records and code) names a file or folder in the repo.
 *
 * @type {Rule}
 */
function brokenMarkdownLink(repo, config) {
  const sources = docs(repo, config).filter((p) => !matches(p, templateGlobs));
  const files = new Set(repo.paths);
  const dirs = new Set(
    repo.paths.flatMap((p) =>
      p
        .split("/")
        .slice(0, -1)
        .map((_, i, parts) => parts.slice(0, i + 1).join("/")),
    ),
  );
  return sources.flatMap((path) => {
    const text = maskCode(repo.read(path));
    return [...text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].flatMap(
      (m) => {
        const raw = m[1] ?? "";
        if (/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(raw)) return [];
        let target;
        try {
          target = decodeURIComponent(raw.split("#")[0]?.split("?")[0] ?? "");
        } catch {
          target = raw;
        }
        if (target === "") return [];
        const resolved = posix
          .normalize(posix.join(posix.dirname(path), target))
          .replace(/\/$/, "");
        if (files.has(resolved) || dirs.has(resolved) || resolved === ".")
          return [];
        return [
          {
            rule: "broken-markdown-link",
            path,
            line: lineLocator(text)(m.index),
            message: `relative link ${raw} points at nothing in the repo: fix the path or remove the link`,
            text: raw,
          },
        ];
      },
    );
  });
}

/** @param {string} spec @returns {[number, number] | undefined} */
function majorMinor(spec) {
  const m = /^[\^~>=v\s]*(\d+)(?:\.(\d+))?/.exec(spec);
  return m ? [Number(m[1]), Number(m[2] ?? 0)] : undefined;
}

/** @param {[number, number]} a @param {[number, number]} b */
function compatible(a, b) {
  return a[0] === b[0] && (a[0] !== 0 || a[1] === b[1]);
}

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/**
 * P17: a version written in Markdown for one of the repo's own packages or dependencies matches package.json (same
 * major, and same minor below 1.0); the README told consumers to install `ui-web@^0.9.0`.
 *
 * @type {Rule}
 */
function docVersionMismatch(repo, config) {
  /** @type {Map<string, { version: [number, number]; source: string }>} */
  const known = new Map();
  for (const { path, pkg } of packages(repo)) {
    if (typeof pkg.name === "string" && typeof pkg.version === "string") {
      const version = majorMinor(pkg.version);
      if (version) known.set(pkg.name, { version, source: `${path} version` });
    }
    for (const field of dependencyFields) {
      const deps = pkg[field];
      if (!isRecord(deps)) continue;
      for (const [name, spec] of Object.entries(deps)) {
        const version = typeof spec === "string" ? majorMinor(spec) : undefined;
        if (version && !known.has(name))
          known.set(name, { version, source: `${path} ${field}` });
      }
    }
  }
  if (known.size === 0) return [];
  const mention =
    /(?<![\w/@.-])(@[a-z0-9][\w.-]*\/[\w.-]+|[a-z0-9][\w.-]*)@([\^~]?\d+(?:\.\d+){0,2})\b|"(@?[\w./-]+)"\s*:\s*"([\^~]?\d+(?:\.\d+){0,2})"/g;
  return docs(repo, config).flatMap((path) => {
    const text = repo.read(path);
    return [...text.matchAll(mention)].flatMap((m) => {
      const name = m[1] ?? m[3] ?? "";
      const spec = m[2] ?? m[4] ?? "";
      const entry = known.get(name);
      const written = majorMinor(spec);
      if (!entry || !written || compatible(entry.version, written)) return [];
      return [
        {
          rule: "doc-version-mismatch",
          path,
          line: lineLocator(text)(m.index),
          message: `says ${name} ${spec} but ${entry.source} is ${entry.version.join(".")}: link to package.json or write the range it has`,
          text: `${name}@${spec}`,
        },
      ];
    });
  });
}

const nonAtomicExemptGlobs = [
  ...alwaysExcluded,
  ...fixtureGlobs,
  ...skillCopies,
  ...testGlobs,
];
const unboundedCacheExemptGlobs = [...nonAtomicExemptGlobs, "**/scripts/**"];

/**
 * RRDPLAT-608: uncapped in-memory `Map`/`Set` replay or cache stores in long-lived handlers.
 *
 * @type {Rule}
 */
function unboundedReplayCache(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, jsSource) && !matches(p, unboundedCacheExemptGlobs),
  )) {
    const source = repo.read(path);
    const lines = source.split("\n");
    for (const line of unboundedMapSetLocations(source, path)) {
      findings.push({
        rule: "unbounded-replay-cache",
        path,
        line,
        severity: "warning",
        message:
          "unbounded in-memory Map/Set cache or replay store: enforce a fixed capacity and settled-only/TTL eviction",
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

/**
 * RRDPLAT-608: non-atomic live-config overwrites or broken multi-file swap rollback ordering.
 *
 * @type {Rule}
 */
function nonAtomicConfigWrite(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter(
    (p) => matches(p, jsSource) && !matches(p, nonAtomicExemptGlobs),
  )) {
    const source = repo.read(path);
    const lines = source.split("\n");
    for (const { line, message } of nonAtomicConfigWriteLocations(
      source,
      path,
    )) {
      findings.push({
        rule: "non-atomic-config-write",
        path,
        line,
        severity: "warning",
        message,
        text: (lines[line - 1] ?? "").trim(),
      });
    }
  }
  return findings;
}

/** Every rule from the 28 Nov 2026 review and anti-repeat runtime checks, in report order. */
export const reviewRules = [
  checkModeUntested,
  unrunTestFile,
  buildPrerequisite,
  duplicatedLongLiteral,
  brokenMarkdownLink,
  docVersionMismatch,
  unboundedReplayCache,
  nonAtomicConfigWrite,
];
