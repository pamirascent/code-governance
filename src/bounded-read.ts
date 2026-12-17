import { constants } from "node:fs";
import { open } from "node:fs/promises";
/** Thrown by `readBoundedRegular` when the file exceeds the byte limit. */
export class BoundedReadTooLargeError extends Error {}

export async function readBoundedRegular(
  path: string,
  limit: number,
): Promise<Buffer> {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error();
    if (stat.size > limit) throw new BoundedReadTooLargeError();
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await handle.read(
        bytes,
        offset,
        Math.min(65536, bytes.length - offset),
        offset,
      );
      if (!read.bytesRead) throw new Error();
      offset += read.bytesRead;
    }
    if ((await handle.stat()).size !== stat.size) throw new Error();
    return bytes;
  } finally {
    await handle.close();
  }
}
import { createHash } from "node:crypto";
export function digest(bytes: Buffer) {
  const hash = createHash("sha256");
  for (let i = 0; i < bytes.length; i += 65536)
    hash.update(bytes.subarray(i, i + 65536));
  return hash.digest("hex");
}
