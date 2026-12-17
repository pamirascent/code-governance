// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Git framing, bounded execution and rejection of malformed blobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blobBatch } from "../src/snapshot-batch.js";
const oid = "a".repeat(40);
await test("[G2-653] 1000 binary records use two reads and preserve order", async () => {
  let calls = 0;
  let count = 0;
  const batch = blobBatch((input) => {
    calls++;
    return Buffer.from(
      input
        .trim()
        .split("\n")
        .map((id) => id + " blob 2\n\0\n\n")
        .join(""),
    );
  });
  for (let i = 0; i < 1000; i++)
    await batch.add(oid, 2, (bytes) => {
      assert.equal(count++, i);
      assert.deepEqual(bytes, Buffer.from([0, 10]));
    });
  await batch.flush();
  assert.equal(count, 1000);
  assert.equal(calls, 2);
});
await test("[G2-653b] reject wrong object, size, terminator and trailing output", async () => {
  for (const raw of [
    "b".repeat(40) + " blob 1\nx\n",
    oid + " blob 2\nxx\n",
    oid + " blob 1\nx",
    oid + " blob 1\nx\ny",
  ]) {
    const batch = blobBatch(() => Buffer.from(raw));
    await batch.add(oid, 1, () => undefined);
    await assert.rejects(batch.flush());
  }
});
