interface BlobRequest {
  oid: string;
  size: number;
  accept: (bytes: Buffer) => Promise<void> | void;
}

/** Git emits a header, exactly size bytes and LF, even for binary content. */
export function blobBatch(
  read: (input: string, limit: number) => Promise<Buffer> | Buffer,
) {
  const requests: BlobRequest[] = [];
  let limit = 0;
  async function flush() {
    if (!requests.length) return;
    const output = await read(
      requests.map((r) => r.oid + "\n").join(""),
      limit,
    );
    let offset = 0;
    for (const { oid, size, accept } of requests) {
      const header = Buffer.from(oid + " blob " + String(size) + "\n");
      if (!output.subarray(offset, offset + header.length).equals(header))
        throw new Error("invalid batch header");
      offset += header.length;
      if (output[offset + size] !== 10) throw new Error("invalid batch length");
      await accept(output.subarray(offset, offset + size));
      offset += size + 1;
    }
    if (offset !== output.length) throw new Error("unexpected batch tail");
    limit = 0;
    requests.length = 0;
  }
  async function add(oid: string, size: number, accept: BlobRequest["accept"]) {
    if (!Number.isSafeInteger(size) || size < 0 || !/^[a-f0-9]{40}$/.test(oid))
      throw new Error("invalid blob");
    if (requests.length >= 512 || limit + size + 64 > 16777216) await flush();
    requests.push({ oid, size, accept });
    limit += size + 64;
  }
  return { flush, add };
}
