import { minimatch } from "minimatch";
import { posix } from "node:path";
import { parseAllDocuments } from "yaml";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

export const lockfileNonRegistryMessage =
  "lockfile resolves a package from git or a file: depend on a published registry version";

const pnpmDepSections = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
];
const pnpmNonRegistryResolution = /^(?:git\+|git:|file:|https?:\/\/codeload)/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {string} source @returns {unknown[]} */
function readYamlDocs(source) {
  try {
    return parseAllDocuments(source)
      .filter((doc) => doc.errors.length === 0)
      .map((doc) => doc.toJSON());
  } catch {
    return [];
  }
}

/** @param {string} source @param {string[]} needles */
function pnpmLine(source, ...needles) {
  const lines = source.split("\n");
  for (const needle of needles) {
    if (!needle) continue;
    const idx = lines.findIndex((line) => line.includes(needle));
    if (idx !== -1) return idx + 1;
  }
  return 0;
}

/** @param {string} pkgKey */
function pnpmPackageName(pkgKey) {
  const trimmed = pkgKey.startsWith("/") ? pkgKey.slice(1) : pkgKey;
  const at = trimmed.indexOf("@", 1);
  return at === -1 ? trimmed : trimmed.slice(0, at);
}

/**
 * Iterate parsed `pnpm-lock.yaml` importer dependencies and package entries.
 * @param {RepoFiles} repo
 * @param {(ctx: { path: string; source: string; lock: Record<string, unknown> }) => void} visitor
 */
function visitPnpmLockfiles(repo, visitor) {
  for (const path of repo.paths.filter((p) =>
    minimatch(p, "**/pnpm-lock.yaml", { dot: true }),
  )) {
    const source = repo.read(path);
    for (const lock of readYamlDocs(source)) {
      if (isRecord(lock)) visitor({ path, source, lock });
    }
  }
}

/**
 * @param {Record<string, unknown>} lock
 * @param {(ctx: { importerDir: string; depName: string; version: string }) => void} onDep
 */
function visitImporterDeps(lock, onDep) {
  const importers = isRecord(lock.importers) ? lock.importers : {};
  for (const [importerDir, importer] of Object.entries(importers)) {
    if (!isRecord(importer)) continue;
    for (const section of pnpmDepSections) {
      const deps = importer[section];
      if (!isRecord(deps)) continue;
      for (const [depName, entry] of Object.entries(deps)) {
        const version = isRecord(entry)
          ? entry.version
          : typeof entry === "string"
            ? entry
            : undefined;
        if (typeof version === "string")
          onDep({ importerDir, depName, version });
      }
    }
  }
}

/**
 * @param {Record<string, unknown>} lock
 * @param {(ctx: { pkgKey: string; res: Record<string, unknown> | undefined; tarball: string | undefined }) => void} onPkg
 */
function visitLockPackages(lock, onPkg) {
  const packages = isRecord(lock.packages) ? lock.packages : {};
  for (const [pkgKey, entry] of Object.entries(packages)) {
    const res =
      isRecord(entry) && isRecord(entry.resolution)
        ? entry.resolution
        : undefined;
    const tarball =
      res && typeof res.tarball === "string" ? res.tarball : undefined;
    onPkg({ pkgKey, res, tarball });
  }
}

/**
 * Find git, file, directory, or codeload resolutions in `pnpm-lock.yaml`.
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
export function pnpmDependencySourceFindings(repo) {
  /** @type {Finding[]} */
  const findings = [];
  visitPnpmLockfiles(repo, ({ path, source, lock }) => {
    visitImporterDeps(lock, ({ depName, version }) => {
      if (!pnpmNonRegistryResolution.test(version)) return;
      findings.push({
        rule: "dependency-source",
        path,
        line: pnpmLine(source, version, depName),
        message: lockfileNonRegistryMessage,
        text: `${depName}: ${version}`,
      });
    });
    visitLockPackages(lock, ({ pkgKey, res, tarball }) => {
      const isGit =
        res?.["type"] === "git" || typeof res?.["repo"] === "string";
      const isDir =
        res?.["type"] === "directory" || typeof res?.["directory"] === "string";
      const badTarball =
        tarball !== undefined && pnpmNonRegistryResolution.test(tarball);
      if (
        !isGit &&
        !isDir &&
        !badTarball &&
        !pnpmNonRegistryResolution.test(pkgKey)
      )
        return;
      findings.push({
        rule: "dependency-source",
        path,
        line: pnpmLine(source, pkgKey, tarball ?? ""),
        message: lockfileNonRegistryMessage,
        text: pkgKey,
      });
    });
  });
  return findings;
}

/**
 * Find unpublished `@buildproveship/*` links or tarball resolutions in `pnpm-lock.yaml`.
 * @param {RepoFiles} repo
 * @param {{ internalScope: string; tarballHosts: RegExp; linkLeavesRepoOrIsBuildOutput: (lockfilePath: string, resolved: string) => boolean }} opts
 * @returns {Finding[]}
 */
export function pnpmUnpublishedInternalFindings(
  repo,
  { internalScope, tarballHosts, linkLeavesRepoOrIsBuildOutput },
) {
  /** @type {Finding[]} */
  const findings = [];
  visitPnpmLockfiles(repo, ({ path, source, lock }) => {
    visitImporterDeps(lock, ({ importerDir, depName, version }) => {
      if (!depName.startsWith(internalScope) || !version.startsWith("link:"))
        return;
      const baseLockPath =
        importerDir === "."
          ? path
          : posix.join(posix.dirname(path), importerDir, "pnpm-lock.yaml");
      const resolved = version.slice("link:".length);
      if (!linkLeavesRepoOrIsBuildOutput(baseLockPath, resolved)) return;
      findings.push({
        rule: "unpublished-internal-dependency",
        path,
        line: pnpmLine(source, version, depName),
        message: `${depName} resolves to "${resolved}": install it from the registry, not a linked local folder`,
        text: `${depName}: ${version}`,
      });
    });
    visitLockPackages(lock, ({ pkgKey, tarball }) => {
      if (!pnpmPackageName(pkgKey).startsWith(internalScope)) return;
      if (
        tarball === undefined ||
        pnpmNonRegistryResolution.test(tarball) ||
        (tarball.startsWith("https://") && !tarballHosts.test(tarball))
      )
        return;
      findings.push({
        rule: "unpublished-internal-dependency",
        path,
        line: pnpmLine(source, pkgKey, tarball),
        message: `${pkgKey} resolves to "${tarball}": install it from the registry, not a release tarball or local file`,
        text: `${pkgKey}: ${tarball}`,
      });
    });
  });
  return findings;
}
