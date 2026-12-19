/** Added/modified lines of one file on the head side of the diff. */
export interface ChangedFile {
  path: string;
  /** Previous path for renames; only informational. */
  oldPath?: string;
  status: "added" | "modified" | "renamed" | "deleted";
  /** 1-based head-side line numbers that were added or changed. */
  lines: readonly number[];
}
