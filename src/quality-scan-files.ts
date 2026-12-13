import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isBinaryContent } from "./binary-content.js";
import { readFileNoFollow } from "./quality-scan-install.js";
import { adapterLimits } from "./scanner-adapter.js";

export const projectEslintConfig =
  /^(?:eslint\.config\.[cm]?[jt]s|\.eslintrc(?:\.[a-z]+)?|\.eslintignore)$/;

export const baseName = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1);

export interface BoundedFiles {
  files: Record<string, string>;
  /** Matching files that could not be passed to the engine, with no content kept. */
  omitted: number;
  /** Why files were omitted, by cause (counts only; no paths or content). */
  causes: Partial<Record<OmissionCause, number>>;
  /** Size of the largest `file-too-large` omission (0 when none). Diagnostic only. */
  largestOversizedBytes?: number;
  /** Files a content classifier proved are not input for the engine (not omissions). */
  notInput?: number;
}

type OmissionCause =
  | "file-count-limit"
  | "file-too-large"
  | "total-size-limit"
  | "not-regular-file"
  | "not-utf8"
  | "binary"
  | "unreadable";

/**
 * Read matching tracked files within the adapter's input limits. Symlinks,
 * non-UTF-8 files and anything over a limit are counted in `omitted`, so the
 * caller can mark the engine incomplete instead of reporting a false clean.
 */
export async function readBoundedFiles(
  repo: string,
  paths: readonly string[],
  match: (path: string) => boolean,
  /**
   * Optional content classifier: `false` proves the file is not input for the
   * engine (for example a JSON file that is not infrastructure-as-code). It runs
   * on the decoded text before the file counts toward any engine bound, may read
   * up to `classifyBytes`, and is only ever used to EXCLUDE; a file it cannot
   * classify (undecodable, binary, over `classifyBytes`) keeps its normal fate.
   */
  classify?: {
    bytes: number;
    isInput: (path: string, text: string) => boolean;
  },
): Promise<BoundedFiles> {
  const files: Record<string, string> = {};
  const causes: BoundedFiles["causes"] = {};
  let omitted = 0;
  let total = 0;
  let largestOversizedBytes = 0;
  let notInput = 0;
  const omit = (cause: OmissionCause): void => {
    omitted += 1;
    causes[cause] = (causes[cause] ?? 0) + 1;
  };
  let kept = 0;
  for (const path of paths.filter(match)) {
    if (kept >= adapterLimits.files) {
      omit("file-count-limit");
      continue;
    }
    try {
      const full = join(repo, path);
      const info = await lstat(full);
      if (!info.isFile()) {
        omit("not-regular-file");
        continue;
      }
      const probe =
        classify !== undefined &&
        info.size <= classify.bytes &&
        (info.size > adapterLimits.fileBytes ||
          total + info.size > adapterLimits.totalBytes);
      if (probe) {
        try {
          const bytes = await readFileNoFollow(full);
          if (
            !isBinaryContent(bytes) &&
            !classify.isInput(
              path,
              new TextDecoder("utf-8", { fatal: true }).decode(bytes),
            )
          ) {
            notInput += 1;
            continue;
          }
        } catch {
          /* Unclassifiable: falls through to the ordinary bound handling. */
        }
      }
      if (info.size > adapterLimits.fileBytes) {
        omit("file-too-large");
        largestOversizedBytes = Math.max(largestOversizedBytes, info.size);
        continue;
      }
      if (total + info.size > adapterLimits.totalBytes) {
        omit("total-size-limit");
        continue;
      }
      let text: string;
      try {
        const bytes = await readFileNoFollow(full);
        if (isBinaryContent(bytes)) {
          omit("binary");
          continue;
        }
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch (error) {
        omit(error instanceof TypeError ? "not-utf8" : "unreadable");
        continue;
      }
      if (classify && !classify.isInput(path, text)) {
        notInput += 1;
        continue;
      }
      total += info.size;
      files[path] = text;
      kept += 1;
    } catch {
      omit("unreadable");
    }
  }
  return { files, omitted, causes, largestOversizedBytes, notInput };
}
