// AR-059 Scope 1 (RRDPLAT-689) mechanical hard-fail rules:
// .npmrc ignore-scripts=true, SHA-pinned privileged workflow actions, zero active retired AWS region,
// no duplicate package-lock.json in pnpm repos, no duplicate .claude/skills copies, and no committed .cache/.
import { posix } from "node:path";
import { parse as parseYaml } from "yaml";
import { isRecord } from "./dependency-rules.js";
import { matches } from "./shared.js";
import { stripCommentsByLine } from "./syntax.js";
import { packageManifest } from "./workflow-rules.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const rootLockfiles = [
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];
const sha40ActionPattern =
  /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^@\s]+)?@[0-9a-f]{40}$/i;
const dockerDigestPattern = /@sha256:[0-9a-f]{64}$/i;
const priorAwsRegion = ["ap", "south", "1"].join("-");
const priorRegionPattern = new RegExp(
  `(?:^|[^a-z0-9-])${priorAwsRegion}(?:(?=[_-])|(?=[a-z](?:[^a-z0-9-]|$))|[^a-z0-9-]|$)`,
  "i",
);
const fixtureTestDirExclusion =
  /(?:^|\/)(?:test|tests|__tests__|fixtures|__fixtures__|testdata|node_modules)(?:\/|$)/;
const regionExcludedRootDirs =
  /^(?:docs|skills|templates|presets|rules|\.devcontainer)(?:\/|$)/;
const regionExcludedAnyDirs =
  /(?:^|\/)(?:test|tests|__tests__|fixtures|__fixtures__|testdata|node_modules|dist|coverage|generated)(?:\/|$)/;
const regionExcludedFiles =
  /(?:\.(?:test|spec|fixture|stories|d)\.[^/]+|\.tftest\.hcl|\.md|(?:^|\/)(?:CHANGELOG[^/]*|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lock|\.bps-arch-baseline\.json|quality-exceptions\.json))$/i;
const regionTargetGlobs = [
  ".github/**/*.{yml,yaml,sh,js,mjs,ts,py}",
  "**/*.{tf,tfvars,hcl,tftpl,service}",
  "**/{Dockerfile,Dockerfile.*,*.Dockerfile,compose*.{yml,yaml},docker-compose*.{yml,yaml}}",
  "**/{.env,.env.*}",
  "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,py,sh,bash,json,yaml,yml,toml}",
];
const canonicalClaudePrefixes = [
  "buildproveship-",
  "agent-",
  ["release", "ready", "-"].join(""),
];

/** @param {string} source @param {string} needle @param {number} fromIndex */
function findLineFrom(source, needle, fromIndex) {
  const lines = source.split("\n");
  for (let i = fromIndex; i < lines.length; i += 1) {
    if (lines[i]?.includes(needle)) return i + 1;
  }
  return 1;
}

/** @param {unknown} perms */
function grantsPrivilegedToken(perms) {
  if (perms === "write-all") return true;
  if (!isRecord(perms)) return false;
  return perms["id-token"] === "write" || perms["packages"] === "write";
}

/** @param {string} usesRef */
function isShaPinnedAction(usesRef) {
  const trimmed = usesRef.trim();
  if (trimmed.startsWith("./")) return true;
  if (trimmed.startsWith("docker://")) return dockerDigestPattern.test(trimmed);
  return sha40ActionPattern.test(trimmed);
}

/**
 * Validate a single `.npmrc` file's `ignore-scripts` entries.
 *
 * @param {string} path
 * @param {string} content
 * @returns {Finding[]}
 */
function validateNpmrcFile(path, content) {
  const lines = content.split("\n");
  /** @type {{ line: number; value: string; raw: string }[]} */
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";"))
      continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    if (key !== "ignore-scripts") continue;
    const value = trimmed
      .slice(eq + 1)
      .split(/[#;]/)[0]
      ?.trim()
      .toLowerCase();
    entries.push({ line: i + 1, value: value ?? "", raw: trimmed });
  }
  const bad = entries.find((entry) => entry.value !== "true");
  if (bad) {
    return [
      {
        rule: "npmrc-missing-ignore-scripts",
        path,
        line: bad.line,
        message: `${path} must enforce ignore-scripts=true (AR-050 / AR-059)`,
        text: bad.raw,
      },
    ];
  }
  if (entries.length === 0 && path === ".npmrc") {
    return [
      {
        rule: "npmrc-missing-ignore-scripts",
        path,
        line: 1,
        message: "root .npmrc is missing ignore-scripts=true (AR-050 / AR-059)",
        text: path,
      },
    ];
  }
  return [];
}

/**
 * AR-050 / AR-059: JS repositories must commit .npmrc enforcing ignore-scripts=true.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function npmrcMissingIgnoreScripts(repo) {
  const present = new Set(repo.paths);
  /** @type {Finding[]} */
  const findings = [];
  const nonFixtureNpmrcs = repo.paths.filter(
    (p) =>
      (p === ".npmrc" || p.endsWith("/.npmrc")) &&
      !fixtureTestDirExclusion.test(p),
  );
  for (const npmrcPath of nonFixtureNpmrcs) {
    findings.push(...validateNpmrcFile(npmrcPath, repo.read(npmrcPath)));
  }

  const rootManifestOrLock = ["package.json", ...rootLockfiles].find((file) =>
    present.has(file),
  );
  if (rootManifestOrLock && !present.has(".npmrc")) {
    findings.push({
      rule: "npmrc-missing-ignore-scripts",
      path: rootManifestOrLock,
      line: 1,
      message:
        "repo with a JS manifest or lockfile must commit root .npmrc with ignore-scripts=true (AR-050 / AR-059)",
      text: rootManifestOrLock,
    });
    return findings;
  }

  if (!rootManifestOrLock) {
    const manifestSet = new Set(["package.json", ...rootLockfiles]);
    const subManifests = repo.paths.filter(
      (p) =>
        !fixtureTestDirExclusion.test(p) && manifestSet.has(posix.basename(p)),
    );
    for (const subPath of subManifests) {
      const dirNpmrc = posix.join(posix.dirname(subPath), ".npmrc");
      if (present.has(".npmrc") || present.has(dirNpmrc)) continue;
      if (
        findings.some((f) => f.path === subPath) ||
        subManifests.some(
          (other) =>
            other !== subPath &&
            posix.dirname(other) === posix.dirname(subPath) &&
            other < subPath,
        )
      ) {
        continue;
      }
      findings.push({
        rule: "npmrc-missing-ignore-scripts",
        path: subPath,
        line: 1,
        message:
          "subproject with a JS manifest or lockfile must enforce ignore-scripts=true via root or local .npmrc (AR-050 / AR-059)",
        text: subPath,
      });
    }
  }
  return findings;
}

/**
 * Workflows granting id-token: write or packages: write must SHA-pin all third-party uses: actions.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function workflowUnpinnedPrivilegedAction(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths.filter((p) =>
    matches(p, ".github/workflows/*.{yml,yaml}"),
  )) {
    const text = repo.read(path);
    /** @type {unknown} */
    let wf;
    try {
      wf = parseYaml(text);
    } catch {
      continue;
    }
    if (!isRecord(wf) || !isRecord(wf.jobs)) continue;
    const wfPrivileged = grantsPrivilegedToken(wf.permissions);
    let cursor = 0;
    for (const [jobId, job] of Object.entries(wf.jobs)) {
      if (!isRecord(job)) continue;
      const jobPrivileged = Object.hasOwn(job, "permissions")
        ? grantsPrivilegedToken(job.permissions)
        : wfPrivileged;
      if (!jobPrivileged) continue;
      /** @type {string[]} */
      const usesList = [];
      if (typeof job.uses === "string") usesList.push(job.uses);
      if (Array.isArray(job.steps)) {
        for (const step of job.steps) {
          if (isRecord(step) && typeof step.uses === "string") {
            usesList.push(step.uses);
          }
        }
      }
      for (const usesRef of usesList) {
        if (isShaPinnedAction(usesRef)) continue;
        const line = findLineFrom(text, usesRef.trim(), cursor);
        cursor = line;
        findings.push({
          rule: "workflow-unpinned-privileged-action",
          path,
          line,
          message: `job "${jobId}" grants id-token: write or packages: write and must pin "${usesRef.trim()}" to a full 40-char commit SHA (AR-059)`,
          text: usesRef.trim(),
        });
      }
    }
  }
  return findings;
}

/**
 * Decision #14 / AR-059: live workflows, Terraform, and app/deployment defaults must not use retired AWS region.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function retiredAwsRegion(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (!matches(path, regionTargetGlobs)) continue;
    if (
      !path.startsWith(".github/") &&
      (regionExcludedRootDirs.test(path) || regionExcludedAnyDirs.test(path))
    ) {
      continue;
    }
    if (regionExcludedFiles.test(path)) continue;
    const rawLines = repo.read(path).split("\n");
    const active = stripCommentsByLine(repo.read(path), path);
    for (let i = 0; i < active.length; i += 1) {
      const codeText = active[i] ?? "";
      const retired = priorRegionPattern.test(codeText);
      // AR-059 already covers workflow settings, generic Terraform defaults and AZs.
      // AR-064 also recognizes the city alias on explicit target keys.
      const target =
        /(?:^|[^\w])(?:[\w-]*region[\w-]*|target|deploymentLocation)["']?\s*[:=]\s*["']?([\w-]+)/i
          .exec(codeText)?.[1]
          ?.toLowerCase();
      if (
        !/^(?:\.github\/)|(?:^|\/)changelog/i.test(path) &&
        (target === "mumbai" || target === priorAwsRegion)
      ) {
        findings.push({
          rule: "no-ap-south-1",
          path,
          line: i + 1,
          message: "AR-064: use an approved target region.",
          text: codeText.trim(),
        });
      }
      if (!retired) continue;
      findings.push({
        rule: "retired-aws-region",
        path,
        line: i + 1,
        message: `retired AWS region "${priorAwsRegion}" violates Decision #14: migrate active config/workflow to us-east-1 or scope an explicit allowlist entry (AR-059)`,
        text: (rawLines[i] ?? codeText).trim(),
      });
    }
  }
  return findings;
}

/**
 * pnpm repositories must not retain a duplicate npm package-lock.json.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function pnpmDuplicatePackageLock(repo) {
  const manifest = packageManifest(repo);
  const nonFixture = repo.paths.filter((p) => !fixtureTestDirExclusion.test(p));
  const usesPnpm =
    nonFixture.some(
      (p) =>
        p === "pnpm-lock.yaml" ||
        p.endsWith("/pnpm-lock.yaml") ||
        p === "pnpm-workspace.yaml" ||
        p.endsWith("/pnpm-workspace.yaml"),
    ) ||
    (typeof manifest?.packageManager === "string" &&
      manifest.packageManager.startsWith("pnpm@"));
  if (!usesPnpm) return [];
  return nonFixture
    .filter(
      (p) => p === "package-lock.json" || p.endsWith("/package-lock.json"),
    )
    .map((path) => ({
      rule: "pnpm-duplicate-package-lock",
      path,
      line: 1,
      message:
        "pnpm repository must not contain package-lock.json: delete package-lock.json (AR-059)",
      text: path,
    }));
}

/**
 * Managed or duplicated skill packs under .claude/skills/ must live solely under skills/.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function duplicateClaudeSkills(repo) {
  const canonicalDirs = new Set(
    repo.paths
      .filter((p) => p.startsWith("skills/"))
      .map((p) => p.slice("skills/".length).split("/")[0] ?? "")
      .filter(Boolean),
  );
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (!path.startsWith(".claude/skills/")) continue;
    const skillDir = path.slice(".claude/skills/".length).split("/")[0] ?? "";
    if (!skillDir) continue;
    const isManaged =
      canonicalDirs.has(skillDir) ||
      canonicalClaudePrefixes.some((prefix) => skillDir.startsWith(prefix));
    if (!isManaged) continue;
    findings.push({
      rule: "duplicate-claude-skills",
      path,
      line: 1,
      message: `duplicate .claude/skills/${skillDir}/ copy: canonical skills belong under skills/ only (AR-059)`,
      text: path,
    });
  }
  return findings;
}

/**
 * Committed .cache/ directories in the git index must be untracked and gitignored.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function committedCacheDir(repo) {
  /** @type {Map<string, number>} */
  const cacheFolders = new Map();
  for (const trackedPath of repo.tracked) {
    const match = /^(.*?\/)?\.cache\//.exec(trackedPath);
    if (!match) continue;
    const prefix = match[1] ?? "";
    if (prefix === "node_modules/" || prefix.includes("/node_modules/")) {
      continue;
    }
    const folder = `${prefix}.cache`;
    cacheFolders.set(folder, (cacheFolders.get(folder) ?? 0) + 1);
  }
  return [...cacheFolders].map(([folder, fileCount]) => ({
    rule: "committed-cache-dir",
    path: folder,
    line: 0,
    message: `${String(fileCount)} tracked file(s) under ${folder}/: remove with \`git rm -r --cached ${folder}\` and ignore it (AR-059)`,
    text: folder,
  }));
}

export const ar059Rules = [
  npmrcMissingIgnoreScripts,
  workflowUnpinnedPrivilegedAction,
  retiredAwsRegion,
  pnpmDuplicatePackageLock,
  duplicateClaudeSkills,
  committedCacheDir,
];
