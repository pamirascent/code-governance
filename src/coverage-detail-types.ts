import { type Ratio } from "./measure-common.js";

export interface FileCoverage {
  path: string;
  lines: Ratio;
  branches: Ratio;
  /** Executable line -> hit count; when available. */
  lineHits?: Record<number, number>;
  /** One entry per branch location; when available. */
  branchHits?: { line: number; hits: number }[];
}

export interface CoverageContext {
  /** Exact source snapshot required for native V8 offsets. */
  sources?: Readonly<Record<string, string>>;
  /** Commit the measures are for. */
  commitSha: string;
  /** Commit the customer says produced the report (reports carry none). */
  reportCommitSha?: string;
  /** Absolute checkout root used to relativize report paths. */
  pathRoot: string;
  /** Exact set of repository-relative files at `commitSha`. */
  files: readonly string[];
  /** Gitignore-style patterns for files excluded from the measure. */
  exclusions?: readonly string[];
  /** Report path -> current path for renamed files. */
  renames?: Readonly<Record<string, string>>;
}
