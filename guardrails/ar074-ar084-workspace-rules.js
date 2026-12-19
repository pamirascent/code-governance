// Static and AST policy guards for AR-080, AR-084, and DR-128 (devDeps, campaignGoal copy, shell polling).
import { posix } from "node:path";
import {
  antiDownloadInData,
  antiDownloadInTs,
} from "./ar074-ar084-campaign.js";
import {
  shellLoopSleepLines,
  workflowRunScripts,
} from "./ar074-ar084-shell.js";
import {
  docOrConfigDir,
  isExcludedRuntime,
  jsExt,
  tsRuntimePackageImports,
  visitRuntimeStrings,
} from "./ar074-ar084-syntax.js";
import { isRecord, parseJsoncLoose } from "./dependency-rules.js";
import { matches } from "./shared.js";

/** @typedef {import("./shared.js").Finding} Finding */
/** @typedef {import("./shared.js").RepoFiles} RepoFiles */

const antiDownloadPattern =
  /\b(?:no\s+app\s+(?:download|needed|required|install)|no\s+download\s+(?:needed|required)|(?:don['’]?t|do\s+not)\s+(?:need\s+to\s+)?download(?:\s+(?:an?|the)\s+app)?|without\s+(?:downloading|an?\s+app(?:\s+download)?)|browser[\s-]+only|(?:one\s+tap|open|launch|straight|runs?|use|play|enter|access|join|shop|book|get\s+in)[^.!?\n]{0,40}\bin\s+safari)\b/i;

const buildScriptPathPattern =
  /(?:^|\/)(?:scripts|build-scripts|tools|\.storybook)(?:\/|$)|(?:^|\/)(?:[\w.-]+\.config(?:\.[\w.-]+)?|build(?:[-_.][\w.-]+)?)\.[cm]?[jt]sx?$/i;

/** @param {Record<string, unknown>} pkg */
function parseManifestDeps(pkg) {
  const prod = new Set();
  for (const field of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const rec = pkg[field];
    if (isRecord(rec)) for (const key of Object.keys(rec)) prod.add(key);
  }
  const devOnly = new Set();
  const dev = pkg["devDependencies"];
  if (isRecord(dev)) {
    for (const key of Object.keys(dev)) if (!prod.has(key)) devOnly.add(key);
  }
  return { prod, devOnly };
}

/**
 * AR-084: Detect runtime source imports of packages listed only in devDependencies.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noProdImportFromDevdeps(repo) {
  /** @type {Map<string, { prod: Set<string>; devOnly: Set<string> }>} */
  const manifests = new Map();
  const buildFiles = new Set();
  for (const pkgPath of repo.paths.filter((p) =>
    matches(p, "**/package.json"),
  )) {
    if (isExcludedRuntime(pkgPath)) continue;
    const parsed = parseJsoncLoose(repo.read(pkgPath));
    if (!isRecord(parsed)) continue;
    const dir = posix.dirname(pkgPath) === "." ? "" : posix.dirname(pkgPath);
    manifests.set(dir, parseManifestDeps(parsed));
    if (isRecord(parsed["scripts"])) {
      for (const [name, cmd] of Object.entries(parsed["scripts"])) {
        if (!/^(?:pre|post)?(?:build|pack|codegen)|^build:/i.test(name))
          continue;
        if (typeof cmd !== "string") continue;
        for (const m of cmd.matchAll(/(?:\.\/)?([\w./-]+\.[cm]?[jt]sx?)\b/g)) {
          const rel = posix.normalize(
            dir ? posix.join(dir, m[1] ?? "") : (m[1] ?? ""),
          );
          buildFiles.add(rel);
        }
      }
    }
  }
  if (manifests.size === 0) return [];

  /** @param {string} filePath */
  const ancestorManifests = (filePath) => {
    /** @type {{ prod: Set<string>; devOnly: Set<string> }[]} */
    const list = [];
    let dir = posix.dirname(filePath);
    while (true) {
      const key = dir === "." ? "" : dir;
      const entry = manifests.get(key);
      if (entry) list.push(entry);
      if (!key) break;
      const parent = posix.dirname(key);
      dir = parent === "." ? "" : parent;
    }
    return list;
  };

  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !jsExt.test(path) ||
      isExcludedRuntime(path) ||
      buildScriptPathPattern.test(path) ||
      buildFiles.has(path)
    )
      continue;
    const chain = ancestorManifests(path);
    if (chain.length === 0) continue;
    for (const { pkg, line, text } of tsRuntimePackageImports(
      repo.read(path),
      path,
    )) {
      let isDevOnly = false;
      for (const m of chain) {
        if (m.prod.has(pkg)) break;
        if (m.devOnly.has(pkg)) {
          isDevOnly = true;
          break;
        }
      }
      if (isDevOnly) {
        findings.push({
          rule: "no-prod-import-from-devdeps",
          path,
          line,
          message: `AR-084: runtime import of "${pkg}" declared only under devDependencies; move it to dependencies or restrict to tests/build scripts.`,
          text,
        });
      }
    }
  }
  return findings;
}

/**
 * DR-128: Detect anti-download or browser-only copy when `campaignGoal === "app_downloads"`.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noAntiDownloadCopyOnAppGoal(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      isExcludedRuntime(path) ||
      docOrConfigDir.test(path) ||
      !/\.(?:[cm]?[jt]sx?|json|ya?ml)$/i.test(path)
    )
      continue;
    const source = repo.read(path);
    if (!source.includes("app_downloads") || !antiDownloadPattern.test(source))
      continue;
    const hits = jsExt.test(path)
      ? antiDownloadInTs(source, path, antiDownloadPattern)
      : antiDownloadInData(source, path, antiDownloadPattern);
    for (const { line, text } of hits) {
      findings.push({
        rule: "no-anti-download-copy-on-app-goal",
        path,
        line,
        message:
          'DR-128: remove "no app download" / "browser only" copy when campaignGoal === "app_downloads"; use an explicit app-download CTA.',
        text,
      });
    }
  }
  return findings;
}

const workflowScriptGlobs = [
  ".github/workflows/*.{yml,yaml}",
  ".github/actions/**/*.{yml,yaml}",
  "**/{workflows,agents}/**/*.{yml,yaml}",
];
const agentScriptPath =
  /(?:^|\/)(?:agents?|workflows?|orchestrat\w*|swarm|scripts|ops|deploy)(?:\/|$)|(?:agent|workflow|orchestrat|swarm)/i;

/**
 * AR-080: Detect shell `sleep <N >= 60>` polling loops inside agent and workflow scripts.
 *
 * @param {RepoFiles} repo
 * @returns {Finding[]}
 */
function noUnboundedShellSleep(repo) {
  /** @type {Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (isExcludedRuntime(path) || docOrConfigDir.test(path)) continue;
    const source = repo.read(path);
    if (!/\bsleep\b/i.test(source)) continue;
    const lines = source.split("\n");
    if (matches(path, workflowScriptGlobs)) {
      for (const { script, baseLine } of workflowRunScripts(source)) {
        for (const localLine of shellLoopSleepLines(script)) {
          const line = baseLine + localLine;
          findings.push({
            rule: "no-unbounded-shell-sleep",
            path,
            line,
            message:
              "AR-080: unbounded shell sleep (>=60s) polling loop in workflow; use bounded short checks or scheduled watchdogs.",
            text: (lines[line - 1] ?? "").trim(),
          });
        }
      }
    } else if (/\.(?:sh|bash|zsh)$/i.test(path)) {
      for (const line of shellLoopSleepLines(source)) {
        findings.push({
          rule: "no-unbounded-shell-sleep",
          path,
          line,
          message:
            "AR-080: unbounded shell sleep (>=60s) polling loop in shell script; use event/watchdog timers instead.",
          text: (lines[line - 1] ?? "").trim(),
        });
      }
    } else if (jsExt.test(path) && agentScriptPath.test(path)) {
      visitRuntimeStrings(source, path, (text, _node, startLine) => {
        if (!/\bsleep\b/.test(text) || !/\b(?:while|until|for)\b/.test(text))
          return;
        for (const localLine of shellLoopSleepLines(text)) {
          const line = startLine + localLine - 1;
          findings.push({
            rule: "no-unbounded-shell-sleep",
            path,
            line,
            message:
              "AR-080: unbounded shell sleep (>=60s) polling loop in agent/workflow script; use scheduled watchdogs.",
            text: (lines[line - 1] ?? "").trim(),
          });
        }
      });
    }
  }
  return findings;
}

export const ar074Ar084WorkspaceRules = [
  noProdImportFromDevdeps,
  noAntiDownloadCopyOnAppGoal,
  noUnboundedShellSleep,
];
