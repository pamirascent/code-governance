import {
  type AdapterFinding,
  type EnvelopeReason,
} from "./adapter-envelope.js";

export interface AdapterConfig {
  engine: { id: string; version: string };
  rulesetVersion: string;
  configVersion: string;
  /** Trusted absolute path to the pinned engine executable. */
  executable: string;
  /**
   * Optional lowercase hex SHA-256 of the executable. When set, the file is
   * read once, hashed, and a private copy of exactly those bytes is what runs;
   * a mismatch is refused before anything executes. Adapters for pinned
   * engines take this from `externalPins`/`osvPin`.
   */
  executableSha256?: string;
  /** Size cap for the executable read; defaults to `adapterLimits.executableBytes`, at most the ceiling. */
  executableMaxBytes?: number;
  /**
   * Engines whose report reporter writes a file (for example jscpd) declare
   * it here. `path` is relative to the private workspace (the engine runs in
   * `<workspace>/source`, so arguments reach it as `../<dir>`); the directory
   * is created first, the file is read with a bounded, no-symlink read after a
   * successful exit, and `parse` receives its content instead of stdout.
   */
  outputFile?: { path: string; maxBytes: number };
  /**
   * JVM engines: the process that actually runs is `runtime.executable` (the
   * JDK's `java`) with `runtime.args` first, and `executable` is the pinned
   * artifact those arguments point at. The literal argument `{engine}` is
   * replaced by the verified private copy of `executable` (a jar), or by
   * `executable` itself when it has no `executableSha256` (an installed
   * distribution whose tree the caller verified).
   */
  runtime?: { executable: string; args: readonly string[] };
  /** Engine needs base tools (for example `uname`): run with a fixed system PATH. */
  systemPath?: boolean;
  /** Engine needs a `HOME` to start: give it the scan's private workspace, never the real home. */
  privateHome?: boolean;
  /** Run before the scan; its trimmed stdout must equal `versionOutput`. */
  versionArgs: readonly string[];
  versionOutput: string;
  /** Always passed first, never caller-controlled. */
  fixedArgs: readonly string[];
  /** Exact-match caller arguments permitted after the fixed ones. */
  allowedArgs: readonly string[];
  /** Exit codes that mean the engine ran (for example ESLint uses 0 and 1). */
  successExitCodes: readonly number[];
  /**
   * Parse stdout (or the declared `outputFile` content) into findings. `partial` marks results the engine reported as
   * incomplete. Throw or return `undefined` for unusable output.
   */
  parse(
    stdout: string,
    context: { sourceRoot: string },
  ): ParsedOutput | undefined;
}

export interface ScannerAdapter extends AdapterConfig {
  stream?: never;
}

export interface ParsedOutput {
  findings: AdapterFinding[];
  partial?: EnvelopeReason;
}
