import type { AdapterEnvelope, AdapterFinding } from "./adapter-envelope.js";

/** Engines the reusable `quality-scan` workflow can run, in report order. */
export const engineIds = [
  "eslint",
  "prettier",
  "gitleaks",
  "osv",
  "trivy",
  "semgrep",
  "jscpd",
  "ruff",
  "mypy",
  "pmd",
  "checkstyle",
  "spotbugs",
  "detekt",
  "ktlint",
  "swiftlint",
  "swiftlint-analyze",
  "shellcheck",
  "shfmt",
  "actionlint",
  "zizmor",
  "hadolint",
  "tflint",
  "yamllint",
  "markdownlint",
] as const;

export type EngineId = (typeof engineIds)[number];

type EngineStatus = "completed" | "failed" | "incomplete" | "skipped";

export interface EngineResult {
  engine: EngineId;
  status: EngineStatus;
  /** Why the engine did not complete cleanly. Required unless `completed`. */
  reason?: string;
  /** For skipped engines: whether skipping is by design or an environment gap. */
  skipKind?: "not-selected" | "not-applicable" | "unavailable";
  version?: string;
  findings: AdapterFinding[];
  /** Validated adapter envelope, when the engine produced one. */
  envelope?: AdapterEnvelope | null;
  /** Findings removed from `findings` by a reviewed, unexpired exception. */
  excepted?: number;
  /** What this engine sent off the runner, shown in the job summary. */
  disclosure?: string;
  /** Binary blobs the committed snapshot skipped (counted, not text-scanned). */
  skippedBinary?: { count: number; bytes: number };
}
export interface Applicability {
  applicable: boolean;
  reason?: string;
}
