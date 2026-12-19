import type { EnvelopeScope } from "./adapter-envelope.js";
import { type InstallableEngine } from "./quality-scan-install.js";
import type { EngineId, EngineResult, OsvMode } from "./quality-scan.js";

export interface RunOptions {
  audience?: "internal" | "customer";
  repo: string;
  scope: EnvelopeScope;
  selected: readonly EngineId[];
  /** Absolute path of each installed engine binary, if installation worked. */
  tools: Partial<
    Record<
      InstallableEngine | "semgrep" | "yamllint" | "markdownlint" | "java",
      string
    >
  >;
  /** Install failure reasons, so a missing engine is reported as failed. */
  installErrors: Partial<Record<EngineId, string>>;
  gitExecutable: string;
  rulesDirectory: string;
  /** `online` (default) sends package metadata to the OSV API; see the summary. */
  osvMode?: OsvMode;
  /** Opt-in repo-relative tsconfig for type-aware ESLint. */
  eslintTsconfig?: string;
}

export type EngineGuard = (
  engine: EngineId,
  run: () => Promise<EngineResult>,
) => Promise<void>;
