import {
  envelopeLimits,
  findingFingerprint,
  type AdapterFinding,
  type EnvelopeReason,
} from "./adapter-envelope.js";
import { maxStreamPages } from "./scanner-process.js";
import { adapterLimits, type ParsedOutput } from "./scanner-adapter.js";

/** Ruff json-lines has one diagnostic per line. Keep only normalized findings between records. */
export function ruffStream(
  parse: (line: string) => ParsedOutput,
  engine = "ruff",
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let partial: EnvelopeReason | undefined;
  const findings: AdapterFinding[] = [];
  const seen = new Map<string, number>();
  function record(line: string) {
    if (Buffer.byteLength(line) > adapterLimits.stdoutBytes)
      throw new RangeError("oversized diagnostic");
    if (!line.trim()) return;
    const result = parse(line);
    const item = result.findings[0];
    if (result.partial || result.findings.length !== 1) {
      partial = "invalid-output";
      return;
    }
    if (findings.length >= envelopeLimits.findings * maxStreamPages)
      throw new RangeError("too many diagnostics");
    const occurrence = seen.get(item.fingerprint) ?? 0;
    seen.set(item.fingerprint, occurrence + 1);
    if (occurrence)
      item.fingerprint = findingFingerprint(engine, item, occurrence);
    findings.push(item);
  }
  return {
    pages: maxStreamPages,
    consume(chunk: Buffer) {
      const lines = (pending + decoder.decode(chunk, { stream: true })).split(
        "\n",
      );
      pending = lines.pop() ?? "";
      if (pending.length > adapterLimits.stdoutBytes)
        throw new RangeError("unterminated diagnostic");
      for (const line of lines) record(line);
    },
    finish(exitCode?: number) {
      record(pending + decoder.decode());
      if (exitCode === 1 && !findings.length) partial = "invalid-output";
      findings.sort(
        (a, b) =>
          a.path.localeCompare(b.path, "en") ||
          a.range.startLine - b.range.startLine ||
          a.range.startColumn - b.range.startColumn ||
          a.fingerprint.localeCompare(b.fingerprint, "en"),
      );
      return { findings, partial };
    },
  };
}
