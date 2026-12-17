import {
  mkdir,
  writeFile,
  lstat,
  readdir,
  realpath,
  open,
} from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
export async function copyStore(
  options: { gitDirectory: string },
  gitDirectory: string,
  snapshotBounds: { objectFiles: number; objectStoreBytes: number },
  checkDeadline: () => void,
  fail: (detail: string) => Error,
) {
  // Copy only bounded ordinary object files into a config-free owned Git-dir.
  // Original local config, include/includeIf, refs and credentials are NEVER read.
  // Copying also closes races with concurrent repository object repacking.
  const objects = join(options.gitDirectory, "objects");
  if (
    !(await lstat(objects)).isDirectory() ||
    (await realpath(objects)) !== objects
  )
    throw fail("object-store-unsafe");
  await mkdir(join(gitDirectory, "objects"), { mode: 0o700 });
  await mkdir(join(gitDirectory, "refs"), { mode: 0o700 });
  await writeFile(join(gitDirectory, "HEAD"), "ref: refs/heads/unused\n", {
    mode: 0o600,
  });
  await writeFile(
    join(gitDirectory, "config"),
    "[core]\nrepositoryformatversion = 0\nbare = true\n",
    { mode: 0o600 },
  );
  let objectBytes = 0;
  let objectFiles = 0;
  const chunk = Buffer.alloc(1048576);
  for (const name of await readdir(objects)) {
    checkDeadline();
    if (!/^(?:[a-f0-9]{2}|pack|info)$/.test(name))
      throw fail("object-store-unexpected-entry");
    const from = join(objects, name);
    if (!(await lstat(from)).isDirectory() || (await realpath(from)) !== from)
      throw fail("object-store-unsafe");
    if (name === "info") {
      const names = await readdir(from);
      if (names.includes("alternates") || names.includes("http-alternates"))
        throw fail("alternates");
      continue;
    }
    await mkdir(join(gitDirectory, "objects", name), { mode: 0o700 });
    for (const file of await readdir(from)) {
      checkDeadline();
      if (
        !(name === "pack"
          ? /^pack-[a-f0-9]{40}\.(?:pack|idx|rev)$/.test(file)
          : /^[a-f0-9]{38}$/.test(file))
      )
        throw fail("object-store-unexpected-entry");
      if (++objectFiles > snapshotBounds.objectFiles)
        throw fail("object-file-count");
      const handle = await open(
        join(from, file),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) throw fail("object-store-unsafe");
        if (stat.size > snapshotBounds.objectStoreBytes - objectBytes)
          throw fail("object-store-bytes");
        objectBytes += stat.size;
        // Stream in fixed chunks so large packs never sit in memory.
        const target = await open(
          join(gitDirectory, "objects", name, file),
          "wx",
          0o600,
        );
        try {
          let offset = 0;
          while (offset < stat.size) {
            checkDeadline();
            const read = await handle.read(
              chunk,
              0,
              Math.min(chunk.length, stat.size - offset),
              offset,
            );
            if (!read.bytesRead) throw fail("object-store-unstable");
            await target.writeFile(chunk.subarray(0, read.bytesRead));
            offset += read.bytesRead;
          }
        } finally {
          await target.close();
        }
        if ((await handle.stat()).size !== stat.size)
          throw fail("object-store-unstable");
      } finally {
        await handle.close();
      }
    }
  }
}
