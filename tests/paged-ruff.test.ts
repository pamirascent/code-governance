/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: stream splitting, page integrity, ordering and exhaustive Ruff evidence.
*/
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ruffStream } from "../src/ruff-stream.js";
import { parseRuffReport, createRuffAdapter } from "../src/ruff-adapter.js";
import {
  readPages,
  paginate,
  pageIndex,
  checkPages,
  attachPages,
  writeEnvelopes,
} from "../src/scanner-pages.js";
import { scopeFromEnvironment } from "../src/quality-scan-run.js";

const stream = () => ruffStream((line) => parseRuffReport("[" + line + "]"));
await test("RRDPLAT-85 keeps every diagnostic across multi-byte boundaries above 4 MiB", async () => {
  const parser = stream();
  let bytes = 0;
  const location = { row: 1, column: 1 };
  const item = {
    filename: "a.py",
    code: "F401",
    message: "é".repeat(420),
    location,
    end_location: location,
  };
  for (let i = 5100; i > 0; i--) {
    location.row = i;
    const line = Buffer.from(JSON.stringify(item) + "\n");
    const split = line.indexOf("é") + 1;
    parser.consume(line.subarray(0, split));
    parser.consume(line.subarray(split));
    bytes += line.length;
  }
  assert.ok(bytes > 4194304);
  const result = parser.finish();
  assert.equal(result.partial, undefined);
  assert.equal(result.findings.length, 5100);
  assert.equal(result.findings[0].range.startLine, 1);
  const { engine, rulesetVersion, configVersion } = createRuffAdapter("/ruff");
  const raw: import("../src/adapter-envelope.js").AdapterEnvelope = {
    ...scopeFromEnvironment({}, "a".repeat(40)),
    schemaVersion: 1,
    engine,
    rulesetVersion,
    configVersion,
    provenance: "adapter-executed",
    status: "completed",
    findings: result.findings,
  };
  const pages = paginate(raw);
  assert.ok(pages.length > 1);
  const inputs = { "a.py": "pass" };
  const index = pageIndex(pages, inputs);
  assert.equal(index.count, 5100);
  const partial = attachPages(
    { engine: "ruff", status: "incomplete", findings: result.findings },
    raw,
    inputs,
  );
  assert.ok(partial.paging);
  const out = await mkdtemp(join(tmpdir(), "ruff-pages-"));
  try {
    await mkdir(join(out, "envelopes"));
    const paths = await writeEnvelopes(out, [partial]);
    const { index: partialIndex, pages: partialPages } = partial.paging;
    assert.equal(partialIndex.status, "incomplete");
    assert.equal(
      await readFile(join(out, paths.get("ruff") ?? ""), "utf8"),
      JSON.stringify(partialIndex),
    );
    for (const [i, page] of partialPages.entries()) {
      assert.equal(page.reason, "omitted-inputs");
      assert.equal(
        await readFile(
          join(out, "envelopes", partialIndex.pages[i].file),
          "utf8",
        ),
        JSON.stringify(page),
      );
    }
    assert.throws(
      () =>
        readPages(
          partialIndex,
          partialPages.map((p) => JSON.stringify(p)),
          raw,
          inputs,
        ),
      /incomplete/,
    );
  } finally {
    await rm(out, { recursive: true, force: true });
  }
  checkPages(index, pages);
  const texts = pages.map((page) => JSON.stringify(page));
  assert.deepEqual(readPages(index, texts, pages[0], inputs), result.findings);
  assert.throws(() => readPages(index, texts, pages[0], {}));
  assert.throws(() =>
    readPages(index, texts, { ...pages[0], tenantId: "other" }, inputs),
  );
  assert.throws(() => {
    checkPages(index, pages.slice(1));
  });
  assert.throws(() => {
    checkPages(index, [pages[1], ...pages.slice(1)]);
  });
  assert.throws(() => {
    checkPages(index, pages.slice().reverse());
  });
  assert.throws(() => {
    checkPages(index, [{ ...pages[0], status: "failed" }, ...pages.slice(1)]);
  });
});
await test("truncated and invalid Ruff records cannot look clean", () => {
  assert.equal(stream().finish(1).partial, "invalid-output");
  const parser = stream();
  parser.consume(Buffer.from("{}\n"));
  assert.equal(parser.finish().partial, "invalid-output");
  const broken = stream();
  broken.consume(Buffer.from("{"));
  assert.throws(() => broken.finish());
});
