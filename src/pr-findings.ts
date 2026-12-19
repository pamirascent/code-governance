import type { ChangedFile } from "./quality-measures-types.js";
import {
  normaliseSeverity,
  severityLevels,
  type EngineResult,
  type Severity,
} from "./quality-scan.js";

export function changedFindings(
  results: readonly EngineResult[],
  files: readonly ChangedFile[],
  threshold: Severity,
) {
  const changes = new Map(files.map((file) => [file.path, file.lines]));
  let unchangedCount = 0;
  const annotations: {
    path: string;
    start_line: number;
    end_line: number;
    annotation_level: "failure" | "warning";
    title: string;
    message: string;
  }[] = [];
  const scoped = results.map((result) => ({
    ...result,
    findings: result.findings.filter((finding) => {
      const lines = changes.get(finding.path) ?? [];
      // Diff hunks are in ascending order. Anchor a multiline issue to its first changed line.
      let lo = 0,
        hi = lines.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (lines[mid] < finding.range.startLine) lo = mid + 1;
        else hi = mid;
      }
      const line = lines.at(lo);
      if (
        line === undefined ||
        (result.engine !== "osv" && line > finding.range.endLine)
      ) {
        unchangedCount++;
        return false;
      }
      const severity = normaliseSeverity(result.engine, finding.nativeSeverity);
      annotations.push({
        path: finding.path,
        start_line: line,
        end_line: line,
        annotation_level:
          severityLevels.indexOf(severity) >= severityLevels.indexOf(threshold)
            ? "failure"
            : "warning",
        title: result.engine + " / " + finding.ruleId,
        message: finding.message,
      });
      return true;
    }),
  }));
  annotations.sort(
    (a, b) =>
      a.path.localeCompare(b.path, "en") ||
      a.start_line - b.start_line ||
      a.title.localeCompare(b.title, "en") ||
      a.message.localeCompare(b.message, "en") ||
      a.annotation_level.localeCompare(b.annotation_level, "en"),
  );
  return { scoped, unchangedCount, annotations };
}
