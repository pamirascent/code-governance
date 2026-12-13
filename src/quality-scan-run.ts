import { legalDenial, customerEngineAllowed } from "./scanner-policy.js";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { type EnvelopeScope, isValidScope } from "./adapter-envelope.js";
import { describeOmissions } from "./committed-snapshot.js";
import { scanCommittedSource } from "./customer-scan.js";
import { type RunOptions, runCoreEngines } from "./quality-scan-engines.js";
import { readBoundedFiles } from "./quality-scan-files.js";
import { executableMatches } from "./quality-scan-install.js";
import {
  applyOmitted,
  failed,
  fromEnvelope,
  fromSlot,
  skipped,
  withParseFailures,
} from "./quality-scan-results.js";
import {
  type EngineId,
  type EngineResult,
  detectApplicability,
  engineIds,
} from "./quality-scan.js";
import { externalPins } from "./scanner-pins.js";
import { releaseReadyRulesVersion, runSemgrepScan } from "./semgrep-adapter.js";
import { systemGit } from "./system-git.js";

const exec = promisify(execFile);
const idSafe = (value: string, fallback: string): string => {
  const cleaned = value.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 128);
  return /^[A-Za-z0-9]/.test(cleaned) ? cleaned : fallback;
};
const repositoryPattern = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

export {
  type Downloader,
  type InstallableEngine,
  installEngine,
  installOnDemand,
  installableEngines,
} from "./quality-scan-install.js";
export { type BoundedFiles, readBoundedFiles } from "./quality-scan-files.js";
export {
  type ExceptionLoad,
  ExceptionSourceError,
  applyGitleaksExceptions,
  applyOmitted,
  fromEnvelope,
  fromSlot,
  loadExceptions,
  mergeEnvelopes,
  parseExceptions,
  withParseFailures,
  withTypeInfoNotes,
} from "./quality-scan-results.js";
export type { RunOptions } from "./quality-scan-engines.js";

/** Committed (tracked) paths of a checkout, sorted for deterministic bounding. */
export async function trackedPaths(
  repo: string,
  gitExecutable?: string,
): Promise<string[]> {
  const git =
    gitExecutable ??
    (process.env.CODE_QUALITY_GIT_EXECUTABLE !== undefined
      ? systemGit(process.platform, process.env.CODE_QUALITY_GIT_EXECUTABLE)
      : "git");
  const { stdout } = await exec(git, ["-C", repo, "ls-files", "-z"], {
    maxBuffer: 64 * 1024 * 1024,
    encoding: "buffer",
  });
  return stdout
    .toString("utf8")
    .split("\0")
    .filter((p) => p !== "")
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Envelope scope from the GitHub Actions environment, with safe fallbacks.
 */
export function scopeFromEnvironment(
  environment: Record<string, string | undefined>,
  commitSha: string,
  repositoryOverride?: string,
): EnvelopeScope {
  const candidate = repositoryOverride ?? environment.GITHUB_REPOSITORY ?? "";
  const repository = repositoryPattern.test(candidate)
    ? candidate
    : "local/repository";
  const scope: EnvelopeScope = {
    tenantId: "github-actions",
    projectId: idSafe(candidate.split("/")[1] ?? "", "project"),
    repository,
    commitSha,
    sourceId: "github-actions",
    jobId: idSafe(environment.GITHUB_RUN_ID ?? "", "local"),
    attemptId: idSafe(environment.GITHUB_RUN_ATTEMPT ?? "", "1"),
  };
  if (!isValidScope(scope)) throw new Error("invalid envelope scope");
  return scope;
}

/** Repository flags identify evidence but cannot authorize internal tools. */
export function workflowAudience(env: Record<string, string | undefined>) {
  return env.GITHUB_ACTIONS === "true" &&
    env.GITHUB_REPOSITORY_OWNER === "pamirascent"
    ? "internal"
    : "customer";
}
/** Run every selected engine against the checked-out commit. Never throws. */
export async function runEngines(options: RunOptions): Promise<EngineResult[]> {
  const paths = await trackedPaths(options.repo);
  const applicability = detectApplicability(paths);
  const out = new Map<EngineId, EngineResult>();
  const todo = (engine: EngineId): boolean => {
    if (!options.selected.includes(engine)) {
      out.set(engine, skipped(engine, "not-selected", "not in scanners list"));
      return false;
    }
    const a = applicability[engine];
    if (!a.applicable) {
      out.set(engine, skipped(engine, "not-applicable", a.reason ?? "n/a"));
      return false;
    }
    if (
      options.audience !== "internal" &&
      engine !== "spotbugs" &&
      !customerEngineAllowed(engine)
    ) {
      out.set(engine, failed(engine, legalDenial));
      return false;
    }
    return true;
  };
  const guard = async (
    engine: EngineId,
    run: () => Promise<EngineResult>,
  ): Promise<void> => {
    if (!todo(engine)) return;
    try {
      out.set(engine, await run());
    } catch {
      out.set(engine, failed(engine, "engine runner threw unexpectedly"));
    }
  };

  await guard("semgrep", async () => {
    const executable = options.tools.semgrep;
    if (!executable)
      return failed(
        "semgrep",
        options.installErrors.semgrep ?? "semgrep is not installed",
      );
    const { files, omitted, causes } = await readBoundedFiles(
      options.repo,
      paths,
      (p) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(p),
    );
    const result = await runSemgrepScan(
      {
        executable,
        ruleset: {
          source: "releaseready-authored",
          path: options.rulesDirectory,
          version: releaseReadyRulesVersion,
        },
        audience: options.audience ?? "customer",
      },
      { scope: options.scope, files },
    );
    if (result.refusal === legalDenial) return failed("semgrep", legalDenial);
    const base = fromEnvelope("semgrep", result.envelope);
    return applyOmitted(
      result.refusal
        ? { ...base, reason: result.refusal }
        : withParseFailures(
            base,
            { parseFailures: result.parseFailures, truncated: false },
            "Semgrep could only partly parse, so they were not fully scanned",
          ),
      omitted,
      causes,
    );
  });

  await runCoreEngines(guard, options, paths);

  const snapshotEngines = (["gitleaks", "jscpd"] as const).filter(todo);
  if (snapshotEngines.length) {
    try {
      const { stdout } = await exec(options.gitExecutable, [
        "-C",
        options.repo,
        "rev-parse",
        "--git-dir",
      ]);
      const gitDirectory = resolve(options.repo, stdout.trim());
      const tools: { gitleaks?: string; jscpd?: string } = {};
      for (const id of snapshotEngines) {
        const path = options.tools[id];
        if (path && (await executableMatches(path, externalPins[id].sha256)))
          tools[id] = path;
      }
      const report = await scanCommittedSource({
        gitExecutable: options.gitExecutable,
        gitDirectory,
        commitSha: options.scope.commitSha,
        tools,
        detailedFindings: true,
      });
      for (const id of snapshotEngines) {
        const slot = report.scanners.find((s) => s.id === id);
        if (!tools[id])
          out.set(
            id,
            failed(id, options.installErrors[id] ?? "engine not installed"),
          );
        else if (!slot) out.set(id, failed(id, "no result from scan"));
        else
          out.set(
            id,
            fromSlot(
              id,
              slot,
              report.sourceError && report.sourceDetail
                ? `${report.sourceError} (${report.sourceDetail})`
                : report.sourceError,
              options.scope,
              report.source?.skippedBinary,
              report.source
                ? describeOmissions(
                    report.source.omitted,
                    report.source.largestOversizedBytes,
                    report.source.skippedBinary,
                  )
                : undefined,
            ),
          );
      }
    } catch {
      for (const id of snapshotEngines)
        out.set(id, failed(id, "committed-snapshot scan threw unexpectedly"));
    }
  }
  return engineIds.map((id) => out.get(id) ?? failed(id, "no result"));
}
