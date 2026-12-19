import { maxStreamPages } from "./scanner-process.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import {
  type AdapterEnvelope,
  type AdapterFinding,
  type EnvelopeScope,
  envelopeLimits,
  validateEnvelope,
} from "./adapter-envelope.js";
import type { EngineResult } from "./quality-scan-shared.js";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function paginate(envelope: AdapterEnvelope) {
  const pages: AdapterEnvelope[] = [];
  const header = { ...envelope, findings: [] };
  const overhead = Buffer.byteLength(JSON.stringify(header));
  let findings: AdapterFinding[] = [];
  let bytes = overhead;
  for (const finding of envelope.findings) {
    const size = Buffer.byteLength(JSON.stringify(finding)) + 1;
    if (
      bytes + size > envelopeLimits.rawBytes ||
      findings.length === envelopeLimits.findings
    ) {
      pages.push({ ...header, findings });
      findings = [];
      bytes = overhead;
    }
    findings.push(finding);
    bytes += size;
  }
  pages.push({ ...header, findings });
  return pages;
}

function pageIndex(
  pages: AdapterEnvelope[],
  files: Readonly<Record<string, string>>,
) {
  return {
    schemaVersion: 1,
    status: pages[0].status,
    inputs: Object.keys(files)
      .sort()
      .map((path) => ({ path, sha256: digest(files[path]) })),
    count: pages.reduce((n, p) => n + p.findings.length, 0),
    pages: pages.map((page, i) => ({
      file: page.engine.id + "." + String(i + 1) + ".json",
      sha256: digest(JSON.stringify(page)),
    })),
  };
}

/** Compare the entire ordered set with its trusted index before evaluating or importing. */
export function checkPages(
  index: ReturnType<typeof pageIndex>,
  pages: AdapterEnvelope[],
) {
  const first = pages.at(0);
  if (
    !first ||
    pages.length > maxStreamPages ||
    pages.length !== index.pages.length
  )
    throw new Error("missing scanner page");
  const header = JSON.stringify({ ...first, findings: [] });
  const seen = new Set<string>();
  for (const [i, page] of pages.entries()) {
    const text = JSON.stringify(page);
    if (
      index.pages[i].file !== page.engine.id + "." + String(i + 1) + ".json" ||
      !validateEnvelope(text, first).ok ||
      (page.status !== "completed" && page.status !== "incomplete") ||
      page.status !== index.status ||
      JSON.stringify({ ...page, findings: [] }) !== header ||
      digest(text) !== index.pages[i].sha256
    )
      throw new Error("invalid scanner page");
    for (const f of page.findings) {
      if (seen.has(f.fingerprint)) throw new Error("duplicate finding");
      seen.add(f.fingerprint);
    }
  }
  if (seen.size !== index.count) throw new Error("incomplete scanner pages");
}

interface PageSet {
  index: ReturnType<typeof pageIndex>;
  pages: AdapterEnvelope[];
}
export type StreamResult =
  AdapterEnvelope | (PageSet & { status: AdapterEnvelope["status"] });

/** Only a single bounded envelope or a verified page set may cross the adapter boundary. */
export function validatedStreamResult(
  raw: AdapterEnvelope,
  scope: EnvelopeScope,
  files: Readonly<Record<string, string>>,
): StreamResult | undefined {
  const pages: AdapterEnvelope[] = [];
  for (const page of paginate(raw)) {
    const checked = validateEnvelope(JSON.stringify(page), scope);
    if (!checked.ok) return undefined;
    pages.push(checked.envelope);
  }
  if (pages.length > maxStreamPages) return undefined;
  if (pages.length === 1) return pages[0];
  const index = pageIndex(pages, files);
  try {
    checkPages(index, pages);
  } catch {
    return undefined;
  }
  return { status: raw.status, index, pages };
}

export type PagedResult = EngineResult & { paging?: PageSet };
/** Omitted inputs change status and serialized size, so revalidate affected pages. */
export function attachPages(
  engine: EngineResult,
  raw: StreamResult,
  files: Readonly<Record<string, string>>,
): PagedResult {
  const omitted = engine.status === "incomplete" && raw.status === "completed";
  if (!omitted) {
    if ("pages" in raw)
      return {
        ...engine,
        envelope: null,
        paging: { pages: raw.pages, index: raw.index },
      };
    return { ...engine, envelope: raw };
  }
  const source = "pages" in raw ? raw.pages : [raw];
  const pages = source.flatMap((page) =>
    paginate({ ...page, status: "incomplete", reason: "omitted-inputs" }),
  );
  const index = pageIndex(pages, files);
  checkPages(index, pages);
  if (pages.length === 1) return { ...engine, envelope: pages[0] };
  return { ...engine, envelope: null, paging: { index, pages } };
}
export async function writeEnvelopes(
  out: string,
  results: readonly PagedResult[],
) {
  const paths = new Map<string, string>();
  for (const r of results) {
    if (r.paging) {
      const { index, pages } = r.paging;
      checkPages(index, pages);
      for (const [i, page] of pages.entries())
        await writeFile(
          join(out, "envelopes", index.pages[i].file),
          JSON.stringify(page),
        );
      const path = "envelopes/" + r.engine + ".pages.json";
      await writeFile(join(out, path), JSON.stringify(index));
      paths.set(r.engine, path);
    } else if (r.envelope) {
      const path = "envelopes/" + r.engine + ".json";
      await writeFile(join(out, path), JSON.stringify(r.envelope));
      paths.set(r.engine, path);
    }
  }
  return paths;
}

/** Reassemble only a complete ordered set for the expected checkout and job. */
export function readPages(
  index: ReturnType<typeof pageIndex>,
  texts: readonly string[],
  scope: EnvelopeScope,
  files: Readonly<Record<string, string>>,
) {
  if (index.status !== "completed")
    throw new Error("incomplete scanner evidence");
  const pages = texts.map((text) => {
    const parsed = validateEnvelope(text, scope);
    if (!parsed.ok) throw new Error("invalid page scope or output");
    return JSON.parse(text) as AdapterEnvelope;
  });
  checkPages(index, pages);
  const expected = pageIndex(pages, files);
  if (
    index.schemaVersion !== expected.schemaVersion ||
    JSON.stringify(index.inputs) !== JSON.stringify(expected.inputs)
  )
    throw new Error("scanner input mismatch");
  return pages.flatMap((page) => page.findings);
}
