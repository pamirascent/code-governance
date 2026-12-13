// Per-file ceilings keep a cleanup in one module from masking debt elsewhere.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

const ledger = ".bps-arch-baseline.json";
const source = /\.(?:[cm]?[jt]sx?|pyi?|java|kt|go|rs|vue|svelte)$/iu;
const nonProduction =
  /(?:^|\/)(?:__tests__|__mocks__|tests?|specs?|fixtures|examples|test-data|node_modules|vendor|dist|coverage|generated|\.fixtures)(?:\/|$)|\.(?:test|spec|stories|fixture|generated|d)\./iu;
const config =
  /(?:^|\/)(?:config(?:uration)?|env|settings|[^/]+[.-]config)(?:\/|\.|$)/iu;
const packages =
  /["'](?:node:sqlite|axios|@hey-api\/openapi-ts|@openapitools\/openapi-generator-cli)(?:\/[^"']*)?["']/gu;
const names =
  /Release[R]eady|noisegatemusicstudio\/code-(?:quality|governance)|\/Volumes\/A010|\/opt\/homebrew/giu;

/** @typedef {Record<string,number>} Counts */
/** @typedef {Record<string,Counts>} Ledger */

/** @param {string} path @param {string} content */
export function measure(path, content) {
  /** @type {Counts} */
  const counts = {};
  if (
    /^scripts\/(?:repository-inventory\/generated\/.*|source-inventory\/[^/]+)\.json$/u.test(
      path,
    ) ||
    path === ".claude/hooks/no-bypass.js" ||
    /^(?:\.claude\/)?skills\/release[r]eady-code-quality(?:\/|$)/u.test(path) ||
    /(?:^|\/)release[r]eady-guardrails\.json$/iu.test(path)
  )
    counts["forbidden-file"] = 1;
  if (nonProduction.test(path)) return counts;
  /** @param {string} key @param {RegExp} re @param {string} text */
  function count(key, re, text) {
    const total = text.match(re)?.length ?? 0;
    if (total) counts[key] = total;
  }
  if (!source.test(path)) {
    if (/(?:^|\/)package\.json$/u.test(path))
      count("dependency", packages, content);
    if (
      /\.(?:sh|bash|yml|yaml|json|toml|md|ini|conf|npmrc)$/iu.test(path) &&
      !/(?:^|\/)(?:CHANGELOG\.md|[^/]*lock\.(?:json|yaml))$/u.test(path)
    )
      count("retired-reference", names, content);
    return counts;
  }
  const lines = content.endsWith("\n")
    ? content.split("\n").length - 1
    : content.split("\n").length;
  if (lines > 500) counts["lines"] = lines;
  const text = content.replace(/^[ \t]*(?:\/\/|#).*$/gmu, "");
  count("retired-reference", names, text);
  count("dependency", packages, text);
  count("database-sync", /\bDatabaseSync\b/gu, text);
  count(
    "raw-sql",
    /\b(?:query|execute|executemany|executescript)\s*\(\s*(?:[fr]{0,2}["'`]\s*(?:select|insert|delete|update|alter|drop|create|with|begin|commit|rollback|truncate|merge)\b|(?:sql|query)\b)/giu,
    text,
  );
  count("gemini-rest", /generativelanguage\.googleapis\.com/giu, text);
  count("classic-gemini", /\bmodels\s*\??\.\s*generate_?content\s*\(/giu, text);
  if (/\.pyi?$/u.test(path)) {
    count(
      "python-api",
      /\b(?:import|from)\s+(?:sqlite3|fcntl|urllib\.request)\b|\bfrom\s+urllib\s+import\s+request\b|\bThreadingHTTPServer\b/gu,
      text,
    );
  } else {
    count(
      "console",
      /\bconsole\s*(?:\??\.\s*\w+|\[["']\w+["']\])\s*\(/gu,
      text,
    );
    if (!config.test(path))
      count(
        "environment",
        /\bprocess\s*(?:\??\.\s*env\b|\[\s*["']env["']\s*\])/gu,
        text,
      );
  }
  return counts;
}

/** @param {string[]} args */
function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** @param {string} text @returns {Ledger} */
function parseLedger(text) {
  const data = /** @type {unknown} */ (JSON.parse(text));
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Invalid baseline");
  for (const row of Object.values(data)) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      !Object.values(row).every((n) => Number.isSafeInteger(n) && n > 0)
    )
      throw new Error("Invalid baseline counts");
  }
  return /** @type {Ledger} */ (data);
}

/** @param {Ledger} current @param {Ledger} baseline @param {boolean} exact */
export function compare(current, baseline, exact) {
  /** @type {string[]} */
  const errors = [];
  for (const file of new Set([
    ...Object.keys(current),
    ...Object.keys(baseline),
  ])) {
    const actual = current[file] ?? {};
    const prior = baseline[file] ?? {};
    for (const rule of new Set([
      ...Object.keys(actual),
      ...Object.keys(prior),
    ])) {
      const value = actual[rule] ?? 0;
      const limit = prior[rule] ?? 0;
      if (value > limit)
        errors.push(
          file +
            " [" +
            rule +
            "] " +
            String(value) +
            " exceeds " +
            String(limit) +
            ". Remove the new violation.",
        );
      if (exact && value < limit)
        errors.push(
          file + " [" + rule + "] lower baseline to " + String(value),
        );
    }
  }
  return errors;
}

/** @param {boolean} staged @param {boolean} print @param {string|undefined} base */
export function scan(staged, print, base) {
  if (git(["rev-parse", "--show-prefix"]).trim())
    throw new Error("Run from repository root");
  const root = realpathSync(".");
  const files = git(
    staged
      ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
      : ["ls-files", "-z"],
  )
    .split("\0")
    .filter(Boolean);
  /** @type {Ledger} */
  const current = Object.create(null);
  const links = new Set(
    git(["ls-files", "--stage", "-z"])
      .split("\0")
      .filter((row) => row.startsWith("120000 "))
      .map((row) => row.slice(row.indexOf("\t") + 1)),
  );
  if (links.has(ledger)) throw new Error("Symlinked baseline");
  for (const file of files) {
    if (file === ledger) continue;
    if (
      !source.test(file) &&
      !/[.](?:sh|bash|yml|yaml|json|toml|md|ini|conf|npmrc)$/iu.test(file)
    )
      continue;
    if (
      links.has(file) ||
      (!staged && lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    )
      throw new Error("Symlinked source: " + file);
    if (!staged && !existsSync(file)) continue;
    if (!staged && !lstatSync(file).isFile())
      throw new Error("Expected regular source file: " + file);
    if (!staged) {
      const rel = relative(root, realpathSync(resolve(file)));
      if (
        isAbsolute(rel) ||
        rel === ".." ||
        rel.startsWith("../") ||
        rel.startsWith("..\\")
      )
        throw new Error("Outside repository: " + file);
    }
    const content = staged
      ? git(["show", ":" + file])
      : readFileSync(file, "utf8");
    if (content.includes("\0"))
      throw new Error("Unexpected binary source: " + file);
    const row = measure(file, content);
    if (Object.keys(row).length) current[file] = row;
  }
  if (print)
    return { output: JSON.stringify(current, null, 2) + "\n", errors: [] };
  if (existsSync(ledger) && !lstatSync(ledger).isFile())
    throw new Error("Baseline must be a regular file");
  const baseline = staged
    ? git(["ls-files", "--", ledger]).trim()
      ? parseLedger(git(["show", ":" + ledger]))
      : {}
    : existsSync(ledger)
      ? parseLedger(readFileSync(ledger, "utf8"))
      : {};
  const errors = compare(current, baseline, !staged);
  if (base) {
    const commit = git([
      "rev-parse",
      "--verify",
      "--end-of-options",
      base + "^{commit}",
    ]).trim();
    if (git(["ls-tree", "--name-only", commit, "--", ledger]).trim()) {
      errors.push(
        ...compare(
          baseline,
          parseLedger(git(["show", commit + ":" + ledger])),
          false,
        ),
      );
    } else if (Object.keys(baseline).length) {
      // On first adoption, only debt present in the trusted base may be recorded.
      /** @type {Ledger} */
      const prior = Object.create(null);
      const paths = new Set(
        git(["ls-tree", "-r", "--name-only", "-z", commit]).split("\0"),
      );
      for (const file of Object.keys(baseline)) {
        if (paths.has(file))
          prior[file] = measure(file, git(["show", commit + ":" + file]));
      }
      errors.push(...compare(baseline, prior, false));
    }
  }
  return { output: "", errors };
}
