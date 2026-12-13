import {
  type AdapterEnvelope,
  type EnvelopeScope,
  validateEnvelope,
} from "./adapter-envelope.js";
import { formatMegabytes } from "./committed-snapshot.js";
import type { ExecutionSlot } from "./customer-scan.js";
import type { EslintScanReport } from "./eslint-adapter.js";
import {
  type GitleaksException,
  classifyGitleaksEnvelope,
} from "./gitleaks-adapter.js";
import type { PrettierScanReport } from "./prettier-adapter.js";
import type { BoundedFiles } from "./quality-scan-files.js";
import type { EngineId, EngineResult } from "./quality-scan.js";
import { externalPins } from "./scanner-pins.js";

export const skipped = (
  engine: EngineId,
  skipKind: NonNullable<EngineResult["skipKind"]>,
  reason: string,
): EngineResult => ({
  engine,
  status: "skipped",
  skipKind,
  reason,
  findings: [],
});

export const failed = (engine: EngineId, reason: string): EngineResult => ({
  engine,
  status: "failed",
  reason,
  findings: [],
});

/** Name the files ESLint could not parse so an incomplete result is actionable. */
export function withParseFailures(
  result: EngineResult,
  report: { parseFailures: readonly string[]; truncated: boolean },
  cannot = "the bundled parser cannot parse and were not linted",
): EngineResult {
  if (report.parseFailures.length === 0 || result.status === "failed")
    return result;
  const shown = report.parseFailures.slice(0, 20).join(", ");
  const more =
    report.parseFailures.length > 20 || report.truncated ? ", and more" : "";
  return {
    ...result,
    reason: `parse-failure: ${String(report.parseFailures.length)} file(s) ${cannot}: ${shown}${more}`,
  };
}

/**
 * Say that type-aware results are partial: modules TypeScript could not
 * resolve (dependencies are never installed) degrade some typed rules to
 * `any`-like behaviour, so the run is `incomplete`, never clean.
 */
export function withTypeInfoNotes(
  result: EngineResult,
  report: Pick<EslintScanReport, "typeAware">,
): EngineResult {
  const typed = report.typeAware;
  if (!typed || typed.unresolvedModuleCount === 0 || result.status === "failed")
    return result;
  const shown = typed.unresolvedModules.slice(0, 10).join(", ");
  const more = typed.unresolvedModuleCount > 10 ? ", and more" : "";
  const note = `type-info-partial: ${String(typed.unresolvedModuleCount)} module(s) did not resolve with ${typed.tsconfig} and no installed dependencies, so some type-aware results may be missing: ${shown}${more}`;
  const prior =
    result.reason && result.reason !== "type-info-partial"
      ? `${result.reason}; `
      : "";
  return { ...result, reason: `${prior}${note}` };
}

/**
 * Say why a Prettier run is not a plain pass: files it could not parse, and
 * config it would not honour (JS/TS config, plugins, custom parsers), which
 * means the repository's own settings were replaced by Prettier defaults.
 */
export function withPrettierNotes(
  result: EngineResult,
  report: PrettierScanReport,
): EngineResult {
  if (result.status === "failed") return result;
  const parts: string[] = [];
  if (report.parseFailures.length > 0)
    parts.push(
      `parse-failure: ${String(report.parseFailures.length)} file(s) Prettier cannot parse and were not checked: ${report.parseFailures.slice(0, 20).join(", ")}${report.parseFailures.length > 20 || report.truncated ? ", and more" : ""}`,
    );
  if (report.configRejected.length > 0)
    parts.push(
      `customer-config-rejected: Prettier config that needs repository code was not loaded (${report.configRejected.slice(0, 20).join(", ")}); Prettier defaults were used for the affected files, so formatting findings may differ from the project's own settings`,
    );
  return parts.length > 0 ? { ...result, reason: parts.join("; ") } : result;
}

/** Map a bounded-input shortfall onto an engine result, never to a clean one. */
export function applyOmitted(
  result: EngineResult,
  omitted: number,
  causes: BoundedFiles["causes"] = {},
  largestOversizedBytes = 0,
): EngineResult {
  if (omitted === 0 || result.status !== "completed") return result;
  const detail = Object.entries(causes)
    .map(([cause, count]) =>
      cause === "file-too-large" && largestOversizedBytes > 0
        ? `${cause}: ${String(count)} (largest ${formatMegabytes(largestOversizedBytes)})`
        : `${cause}: ${String(count)}`,
    )
    .join(", ");
  return {
    ...result,
    status: "incomplete",
    reason: `${String(omitted)} file(s) exceeded adapter input limits, were unreadable or not UTF-8 and were not scanned${detail ? ` (${detail})` : ""}`,
  };
}

/**
 * The manifest version is always the envelope's own `engine.version`, never a
 * separately kept copy: the collector requires the two to be equal.
 */
export const fromEnvelope = (
  engine: EngineId,
  envelope: AdapterEnvelope,
): EngineResult => ({
  engine,
  status: envelope.status,
  reason: envelope.reason,
  version: envelope.engine.version,
  findings: envelope.findings,
  envelope,
  ...(envelope.status === "skipped"
    ? { skipKind: "unavailable" as const }
    : {}),
});

/** Stable reason token first, then the cause breakdown in parentheses. */
const rowReason = (token: string, detail: string | undefined): string =>
  detail ? `${token} (${detail})` : token;

/** Map a customer-scan slot (gitleaks/jscpd) onto an engine result. */
export function fromSlot(
  engine: "gitleaks" | "jscpd",
  slot: ExecutionSlot,
  sourceError: string | undefined,
  scope: EnvelopeScope,
  skippedBinary?: { count: number; bytes: number },
  omissionNote?: string,
): EngineResult {
  const version = externalPins[engine].version;
  if (sourceError)
    return {
      ...failed(engine, `committed snapshot unavailable: ${sourceError}`),
      version,
    };
  const status =
    slot.state === "completed" && slot.evidence === "executed"
      ? "completed"
      : slot.state === "limited"
        ? "incomplete"
        : "failed";
  const findings = status === "completed" ? (slot.findings ?? []) : [];
  const result: EngineResult = {
    engine,
    status,
    version,
    findings,
    ...(status === "completed"
      ? {}
      : {
          reason: rowReason(
            slot.reason ?? `engine state ${slot.state}`,
            slot.reason === "snapshot-entries-omitted"
              ? omissionNote
              : slot.detail,
          ),
        }),
    ...(skippedBinary?.count ? { skippedBinary } : {}),
  };
  if (status === "completed") {
    const checked = validateEnvelope(
      {
        schemaVersion: 1,
        provenance: "adapter-executed",
        ...scope,
        engine: { id: engine, version },
        rulesetVersion: slot.coverage,
        configVersion: slot.config ?? "bundled-v1",
        status: "completed",
        findings,
      },
      scope,
    );
    result.envelope = checked.ok ? checked.envelope : null;
  }
  return result;
}

const envelopeStatusRank = {
  completed: 0,
  skipped: 1,
  incomplete: 2,
  failed: 3,
};

/** Combine per-lockfile OSV envelopes: the worst status wins, findings concatenate. */
export function mergeEnvelopes(
  envelopes: readonly AdapterEnvelope[],
): AdapterEnvelope {
  const first = envelopes.at(0);
  const rest = envelopes.slice(1);
  if (!first) throw new Error("no envelopes to merge");
  if (!rest.length) return first;
  const worst = envelopes.reduce((a, b) =>
    envelopeStatusRank[b.status] > envelopeStatusRank[a.status] ? b : a,
  );
  const mixed = envelopes.some((e) => e.status !== worst.status);
  const status =
    worst.status === "skipped" && mixed ? "incomplete" : worst.status;
  const merged: AdapterEnvelope = {
    ...first,
    status,
    findings: envelopes.flatMap((e) => e.findings),
  };
  delete merged.reason;
  if (status !== "completed")
    merged.reason = worst.reason ?? "incomplete-history";
  return merged;
}

/**
 * Apply reviewed gitleaks exceptions to a result. Only findings matching an
 * exception's exact fingerprint, rule and path, unexpired and within the 90-day
 * cap, are removed from `findings`; the envelope keeps every finding.
 */
export function applyGitleaksExceptions(
  result: EngineResult,
  exceptions: readonly GitleaksException[],
  now: Date,
): EngineResult {
  if (result.engine !== "gitleaks" || !result.envelope || !exceptions.length)
    return result;
  const classified = classifyGitleaksEnvelope(result.envelope, {
    exceptions,
    now,
  });
  if (!classified.counts.excepted) return result;
  return {
    ...result,
    findings: classified.active,
    excepted: classified.counts.excepted,
  };
}

/** Parse `{ "gitleaks": [...] }`; throws on anything else rather than guessing. */
export function parseExceptions(text: string): GitleaksException[] {
  const parsed: unknown = JSON.parse(text);
  const list =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { gitleaks?: unknown }).gitleaks
      : undefined;
  if (!Array.isArray(list))
    throw new Error("exceptions file needs a gitleaks array");
  return list as GitleaksException[];
}

export interface ExceptionLoad {
  /** Exceptions that may suppress findings in this run. */
  exceptions: GitleaksException[];
  /** Where they came from; pull requests never use their own file. */
  source: "base-commit" | "scanned-commit";
  baseSha?: string;
  /** Added or changed by the scanned commit but not yet in force (PR only). */
  pending: GitleaksException[];
  /** Set when the PR's own exceptions file could not be read for the pending list. */
  pendingError?: string;
}

export class ExceptionSourceError extends Error {}

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, v]) => [k, sorted(v)]),
        )
      : value;
const canonical = (e: GitleaksException): string => JSON.stringify(sorted(e));

/** Choose and read the reviewed exceptions (base commit on pull_request, head otherwise). */
export async function loadExceptions(input: {
  environment: Readonly<Record<string, string | undefined>>;
  readHead: () => Promise<string | undefined>;
  readBase: (baseSha: string) => Promise<string | undefined>;
  readEvent: (path: string) => Promise<string>;
}): Promise<ExceptionLoad> {
  const { environment: env } = input;
  const parse = (text: string | undefined) =>
    text === undefined ? [] : parseExceptions(text);
  const eventName = env.GITHUB_EVENT_NAME ?? "";
  if (eventName !== "pull_request" && eventName !== "pull_request_target")
    return {
      exceptions: parse(await input.readHead()),
      source: "scanned-commit",
      pending: [],
    };
  let baseSha: unknown;
  try {
    const event: unknown = JSON.parse(
      await input.readEvent(env.GITHUB_EVENT_PATH ?? ""),
    );
    const pr = (event as { pull_request?: { base?: { sha?: unknown } } })
      .pull_request;
    baseSha = pr?.base?.sha;
  } catch {
    baseSha = undefined;
  }
  if (typeof baseSha !== "string" || !/^[0-9a-f]{40}$/.test(baseSha))
    throw new ExceptionSourceError(
      "pull request base commit could not be determined",
    );
  let exceptions: GitleaksException[];
  try {
    exceptions = parse(await input.readBase(baseSha));
  } catch {
    throw new ExceptionSourceError(
      "exceptions file at the pull request base commit could not be read",
    );
  }
  const inForce = new Set(exceptions.map(canonical));
  let pending: GitleaksException[] = [];
  let pendingError: string | undefined;
  try {
    pending = parse(await input.readHead()).filter(
      (e) => !inForce.has(canonical(e)),
    );
  } catch {
    pendingError = "exceptions file in this pull request is malformed";
  }
  return {
    exceptions,
    source: "base-commit",
    baseSha,
    pending,
    ...(pendingError ? { pendingError } : {}),
  };
}
