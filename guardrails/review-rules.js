// Rules from the 28 Nov 2026 frontend-ui review (46 findings, RRDSCRUM-734), adopted for every repo in RRDPLAT-165.
// Each rule names its class (P1…P18 in the review's prevention table); the skill's rule 11 explains the fix.
import { posix } from "node:path";
import { longStringLiterals } from "./syntax.js";
import {
  alwaysExcluded,
  generatedGlobs,
  matches,
  skillCopies,
  testGlobs,
} from "./rules.js";

/** @typedef {import("./rules.js").Rule} Rule */
/** @typedef {import("./rules.js").RepoFiles} RepoFiles */
/** @typedef {import("./rules.js").Finding} Finding */

const jsSource = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const testFile = "**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const fixtureGlobs = [
  "**/fixtures/**",
  "**/__fixtures__/**",
  "**/testdata/**",
  "**/*.d.ts",
];
const historyGlobs = ["**/CHANGELOG*.md", "**/docs/history/**"];
/** Templates are copied into other repos, so their links resolve there, not here. */
const templateGlobs = ["**/templates/**"];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} text @param {number} index */
function lineAt(text, index) {
  return text.slice(0, index).split("\n").length;
}

/**
 * Each package.json in the repo with its folder ("" at the root) and its scripts.
 *
 * @param {RepoFiles} repo
 */
function packages(repo) {
  return repo.paths
    .filter((p) => matches(p, "**/package.json"))
    .flatMap((path) => {
      /** @type {unknown} */
      let pkg;
      try {
        pkg = JSON.parse(repo.read(path));
      } catch {
        return []; // dependency-source reports a package.json that does not parse
      }
      if (!isRecord(pkg)) return [];
      /** @type {Record<string, string>} */
      const scripts = {};
      if (isRecord(pkg.scripts)) {
        for (const [name, command] of Object.entries(pkg.scripts)) {
          if (typeof command === "string") scripts[name] = command;
        }
      }
      const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
      return [{ path, dir, pkg, scripts }];
    });
}

/** @param {string} dir @param {string} relative */
function inDir(dir, relative) {
  return posix.normalize(dir === "" ? relative : `${dir}/${relative}`);
}

/** @param {string} path @param {string} dir */
function isUnder(path, dir) {
  return dir === "" || path.startsWith(`${dir}/`);
}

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
          line: lineAt(text, flag.index),
          message: `takes --check and writes files, but no test runs ${name} with --check: add one that proves check mode writes nothing`,
        },
      ];
    });
}

// ---------------------------------------------------------------------------------------------------------------
// P11: a test file that no runner picks up.

const runnerConfigNames = {
  vitest: "{vitest,vite}.config.{ts,mts,cts,js,mjs,cjs}",
  vitestWorkspace: "vitest.workspace.{ts,mts,js,mjs,json}",
  jest: "jest.config.{ts,mts,cts,js,mjs,cjs,json}",
  playwright: "playwright.config.{ts,mts,cts,js,mjs,cjs}",
};

/** @param {string} command */
function commandTokens(command) {
  return command
    .split(/[\s;&|()]+/)
    .map((t) => t.replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

/** Config files a command names with `--config x`, `--config=x` or `-c x`. @param {string[]} tokens */
function configTokens(tokens) {
  return tokens.flatMap((token, i) => {
    if (token.startsWith("--config=")) return [token.slice(9)];
    if (token === "--config" || token === "-c") return [tokens[i + 1] ?? ""];
    return [];
  });
}

/** Path or glob arguments of a command (not flags, not script or binary names). @param {string[]} tokens */
function pathTokens(tokens) {
  return tokens.filter(
    (t) =>
      !t.startsWith("-") &&
      !t.includes("=") &&
      (t.includes("/") ||
        t.includes("*") ||
        /\.(?:[cm]?[jt]sx?)$/.test(t) ||
        /^[\w.-]+$/.test(t)),
  );
}

const outputSegment = /^(?:dist|build|\.build|out)$/;
/** `node <runner file>` without `--test`: a runner script that finds the tests itself. */
const customRunner =
  /(?:^|[\s;&|])node\s+(?:--[\w-]+(?:=\S+)?\s+)*(?!--test)[\w./-]*(?:test|spec)[\w.-]*runner[\w.-]*\.[cm]?[jt]s\b/;

/**
 * A path or glob into build output (`dist/tests/*.test.js`) also covers the source it was compiled from
 * (`tests/a.test.ts`): compare without the extension, dropping leading folders up to the source root.
 *
 * @param {string} token
 */
function compiledSource(token) {
  const parts = posix.normalize(token).split("/");
  const at = parts.findIndex((part) => outputSegment.test(part));
  if (at === -1) return undefined;
  const rest = parts.slice(at + 1);
  const stem = (/** @type {string} */ p) => p.replace(/\.[cm]?[jt]sx?$/, "");
  return (/** @type {string} */ dir) => (/** @type {string} */ path) =>
    isUnder(path, dir) &&
    rest.some((_, i) => {
      const glob = stem(rest.slice(i).join("/"));
      const relative = stem(dir === "" ? path : path.slice(dir.length + 1));
      return (
        glob !== "" && (matches(relative, glob) || isUnder(relative, glob))
      );
    });
}

/** Array fields of runner configs that list test globs. */
const includeField = {
  include: /\binclude\s*:\s*\[([^\]]*)\]/g,
  testMatch: /\btestMatch\s*:\s*\[([^\]]*)\]/g,
};

/** String literals inside `include: [ … ]` or `testMatch: [ … ]` arrays. @param {string} text @param {"include" | "testMatch"} key */
function arrayStrings(text, key) {
  return [...text.matchAll(includeField[key])].flatMap((m) =>
    [...(m[1] ?? "").matchAll(/["'`]([^"'`]+)["'`]/g)].map((s) => s[1] ?? ""),
  );
}

/**
 * Predicates saying which test files the runners in one package pick up.
 *
 * @param {RepoFiles} repo
 * @param {{ dir: string; scripts: Record<string, string> }} pkg
 * @returns {((path: string) => boolean)[]}
 */
function runnerCoverage(repo, pkg) {
  /** @type {((path: string) => boolean)[]} */
  const covers = [];
  const commands = Object.values(pkg.scripts);
  const allIn = (/** @type {string} */ dir) => (/** @type {string} */ path) =>
    isUnder(path, dir);
  /** @param {string} glob */
  const byGlob = (glob) => (/** @type {string} */ path) =>
    matches(path, glob) || isUnder(path, glob.replace(/\/$/, ""));
  const ownConfig = (/** @type {string} */ names) =>
    repo.paths.filter(
      (p) => posix.dirname(p) === (pkg.dir || ".") && matches(p, `**/${names}`),
    );
  const named = commands.flatMap((c) =>
    configTokens(commandTokens(c)).map((t) => inDir(pkg.dir, t)),
  );
  const uses = (/** @type {RegExp} */ re) => commands.some((c) => re.test(c));

  for (const command of commands) {
    const tokens = commandTokens(command);
    const testIndex = tokens.findIndex((t) => t === "--test");
    for (const token of pathTokens(tokens)) {
      covers.push(byGlob(inDir(pkg.dir, token)));
      const compiled = compiledSource(token);
      if (compiled) covers.push(compiled(pkg.dir));
    }
    // A test script that runs its own runner file (`node scripts/test-runner.mjs`) decides itself what it runs.
    if (customRunner.test(command)) covers.push(allIn(pkg.dir));
    // `node --test` with no file argument runs Node's default patterns over the folder.
    if (
      testIndex !== -1 &&
      pathTokens(tokens.slice(testIndex + 1)).every((t) => /^[\w.-]+$/.test(t))
    ) {
      covers.push(allIn(pkg.dir));
    }
  }

  const vitestConfigs = [
    ...ownConfig(runnerConfigNames.vitest),
    ...ownConfig(runnerConfigNames.vitestWorkspace),
    ...named.filter((p) => /vite(?:st)?\.(?:config|workspace)\./.test(p)),
  ].filter((p) => repo.paths.includes(p));
  const jestConfigs = [
    ...ownConfig(runnerConfigNames.jest),
    ...named.filter((p) => /jest\.config\./.test(p)),
  ].filter((p) => repo.paths.includes(p));
  const playwrightConfigs = [
    ...ownConfig(runnerConfigNames.playwright),
    ...named.filter((p) => /playwright[\w.-]*\.config\./.test(p)),
  ].filter((p) => repo.paths.includes(p));

  for (const [used, configs, key] of /** @type {const} */ ([
    [
      uses(/\bvitest\b/) || vitestConfigs.some((p) => /vitest/.test(p)),
      vitestConfigs,
      "include",
    ],
    [uses(/\bjest\b/) || jestConfigs.length > 0, jestConfigs, "testMatch"],
  ])) {
    if (!used) continue;
    const globs = configs.flatMap((p) =>
      arrayStrings(repo.read(p), key).map((g) => inDir(posix.dirname(p), g)),
    );
    if (globs.length === 0) covers.push(allIn(pkg.dir));
    else for (const glob of globs) covers.push(byGlob(glob));
  }

  if (uses(/\bplaywright\s+test\b/) || playwrightConfigs.length > 0) {
    for (const config of playwrightConfigs) {
      const dir = posix.dirname(config) === "." ? "" : posix.dirname(config);
      const text = repo.read(config);
      const testDirs = [
        ...text.matchAll(/\btestDir\s*:\s*(["'`])([^"'`]+)\1/g),
      ].map((m) => inDir(dir, m[2] ?? ""));
      // A testDir built with path.join() cannot be read statically: count the config folder.
      const computed = /\btestDir\s*:\s*[^"'`\s]/.test(text);
      if (testDirs.length === 0 || computed) covers.push(allIn(dir));
      for (const testDir of testDirs)
        covers.push(allIn(testDir === "." ? "" : testDir));
    }
  }
  return covers;
}

/**
 * P11: every `*.test.*` / `*.spec.*` file is matched by a package script, the Vitest or Jest `include`/`testMatch`, a
 * Playwright `testDir`, or `node --test`'s defaults; `contact-email.test.mjs` ran nowhere.
 *
 * @type {Rule}
 */
function unrunTestFile(repo) {
  const covers = packages(repo).flatMap((pkg) => runnerCoverage(repo, pkg));
  return repo.paths
    .filter(
      (p) =>
        matches(p, testFile) &&
        !matches(p, [
          ...fixtureGlobs,
          ...templateGlobs,
          ...skillCopies,
          ...alwaysExcluded,
        ]),
    )
    .filter((path) => !covers.some((covered) => covered(path)))
    .map((path) => ({
      rule: "unrun-test-file",
      path,
      line: 0,
      message:
        "no package script, Vitest/Jest include, Playwright testDir or node --test run picks up this test file: add it to the runner or delete it",
    }));
}

// ---------------------------------------------------------------------------------------------------------------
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
  return [...command.matchAll(/\bnpm\s+run\s+(?:-s\s+)?([\w:.-]+)/g)].some(
    (m) => builds(scripts, m[1] ?? "", seen),
  );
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
            const script = /\bnpm\s+run\s+([\w:.-]+)/.exec(command)?.[1];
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
        line: index === -1 ? 0 : lineAt(text, index),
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
            line: lineAt(text, m.index),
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
          line: lineAt(text, m.index),
          message: `says ${name} ${spec} but ${entry.source} is ${entry.version.join(".")}: link to package.json or write the range it has`,
          text: `${name}@${spec}`,
        },
      ];
    });
  });
}

/** Every rule from the 28 Nov 2026 review, in report order. */
export const reviewRules = [
  checkModeUntested,
  unrunTestFile,
  buildPrerequisite,
  duplicatedLongLiteral,
  brokenMarkdownLink,
  docVersionMismatch,
];
