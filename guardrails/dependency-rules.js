// Dependency, lockfile, tsconfig, and build-script guardrails (RR-14, RR-15, TDM-11, TDM-12, UPF-14, UPF-16, RPT-08, RPT-15).
import {
  parse as parseJsonc,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser";
import { posix } from "node:path";
import {
  lockfileNonRegistryMessage,
  pnpmDependencySourceFindings,
  pnpmUnpublishedInternalFindings,
} from "./pnpm-lock-rules.js";
import { matches } from "./shared.js";
import { lineLocator } from "./syntax.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */
/** @typedef {import("./shared.js").Rule} Rule */

/** @param {RepoFiles} repo @param {string} path @returns {unknown} */
export function readJsonc(repo, path) {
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

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} text @returns {unknown} */
export function parseJsoncLoose(text) {
  return /** @type {unknown} */ (
    parseJsonc(text, [], { allowTrailingComma: true })
  );
}

/**
 * Locate a JSON property by its full path using the existing JSONC parser, not a text match against another key.
 *
 * @param {RepoFiles} repo @param {string} path @param {string[]} trail
 */
function lineOf(repo, path, trail) {
  const source = repo.read(path);
  let node = parseTree(source, [], { allowTrailingComma: true });
  for (const segment of trail) {
    node = node?.children?.findLast(
      (child) => child.children?.[0]?.value === segment,
    )?.children?.[1];
  }
  const key = node?.parent?.children?.[0];
  return key ? lineLocator(source)(key.offset) : 0;
}

const internalCaretSpec = /^\^\d+\.\d+\.\d+(?:-[\w.]+)?$/;
export const dependencyFields = [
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
  /^[\w.-]+\/[\w.-]+(?:#.*)?$/,
];

const internalScope = "@buildproveship/";
const localDirectorySpec =
  /^(?:\.{1,2}(?:[\\/]|$)|~\/|\/|[a-z]:[\\/]|\\\\|[^:@\s]+[\\/])/i;
const localOrBuildSpec = [localDirectorySpec, /(?:^|\/)(?:dist|build)(?:\/|$)/];
const tarballHosts =
  /^https:\/\/(?:github\.com|codeload\.github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com)\//;

/** @param {unknown} node @param {string[]} trail @returns {Generator<[string[], string]>} */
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
 * Yield every dependency spec entry across all `package.json` files in the repo.
 *
 * @param {RepoFiles} repo
 */
function* packageDependencyEntries(repo) {
  for (const path of repo.paths.filter((p) => matches(p, "**/package.json"))) {
    const pkg = readJsonc(repo, path);
    if (!isRecord(pkg)) continue;
    for (const field of dependencyFields) {
      for (const [trail, spec] of specs(pkg[field], [])) {
        const leaf = trail.at(-1) ?? "";
        const key = leaf === "." ? (trail.at(-2) ?? "") : leaf;
        yield { path, field, trail, key, spec };
      }
    }
  }
}

/** @param {string} name @param {string} spec */
function aliasTarget(name, spec) {
  const alias = /^npm:((?:@[^/@]+\/)?[^@]+)(?:@(.*))?$/.exec(spec);
  return alias
    ? { name: alias[1] ?? name, spec: alias[2] || "*" }
    : { name, spec };
}

/** @param {string} lockfilePath @param {string} resolved */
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
 * RR-14, RR-15, FUI-04, TDM-11, TDM-12, UPF-16, RPT-15: dependencies come from the registry, internal ones as `^`.
 *
 * @type {Rule}
 */
function dependencySource(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const { path, field, trail, key, spec } of packageDependencyEntries(
    repo,
  )) {
    const where = `${field}.${trail.join(".")}`;
    if (
      nonRegistrySpec.some((re) => re.test(spec)) ||
      (!key.startsWith(internalScope) && localDirectorySpec.test(spec))
    ) {
      findings.push({
        rule: "dependency-source",
        path,
        line: lineOf(repo, path, [field, ...trail]),
        message: `${where} is "${spec}": depend on a published registry version (^x.y.z), not a git, SHA, tarball or file source`,
        text: `${key}: ${spec}`,
      });
    } else if (
      key.startsWith(internalScope) &&
      field !== "overrides" &&
      !spec.startsWith("npm:") &&
      !internalCaretSpec.test(spec)
    ) {
      findings.push({
        rule: "dependency-source",
        path,
        line: lineOf(repo, path, [field, ...trail]),
        message: `${where} is "${spec}": internal packages are depended on as a caret range (^x.y.z)`,
        text: `${key}: ${spec}`,
      });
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

/**
 * Nov 2026 review: `@buildproveship/*` installed from outside the registry via `npm:` alias, `overrides`, or lockfiles.
 *
 * @type {Rule}
 */
function unpublishedInternalDependency(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const { path, field, trail, key, spec } of packageDependencyEntries(
    repo,
  )) {
    const target = aliasTarget(key, spec);
    const internalName = key.startsWith(internalScope) ? key : target.name;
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

export const dependencyRules = [
  dependencySource,
  unpublishedInternalDependency,
  tsconfig,
  buildInDependency,
];
