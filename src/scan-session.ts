import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { digest, readBoundedRegular } from "./bounded-read.js";

// One pinned image per active engine. No path-only trust, cross-run cache or
// reuse of mutable workspaces. Each invocation gets a fresh executable copy.
interface Session {
  image?: { path: string; sha: string; bytes: Buffer; probe?: string };
}
const sessions = new AsyncLocalStorage<Session>();
export function inEngineSession<T>(run: () => Promise<T>) {
  return sessions.run({}, run);
}
export async function verifiedImage(path: string, sha: string, limit: number) {
  const session = sessions.getStore();
  const cached = session?.image;
  if (
    cached?.path === resolve(path) &&
    cached.sha === sha &&
    cached.bytes.length <= limit
  )
    return cached;
  const bytes = await readBoundedRegular(path, limit);
  if (digest(bytes) !== sha) throw new Error("engine-version-mismatch");
  const image: NonNullable<Session["image"]> = {
    path: resolve(path),
    sha,
    bytes,
  };
  if (session) session.image = image;
  return image;
}

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { runScannerProcess } from "./scanner-process.js";

export function probeKey(
  args: readonly string[],
  output: string,
  systemPath?: boolean,
) {
  return JSON.stringify([args, output, systemPath === true]);
}

/** Discover the version from the verified bytes in the same environment as runAdapter. */
export async function probeImage(path: string, args: readonly string[]) {
  const image = sessions.getStore()?.image;
  if (image?.path !== resolve(path) || process.platform !== "linux")
    return undefined;
  const cwd = await mkdtemp(resolve(tmpdir(), "version-"));
  let uncertain = false;
  try {
    const executable = resolve(cwd, "engine");
    await writeFile(executable, image.bytes, { flag: "wx", mode: 0o700 });
    const result = await runScannerProcess({
      executable,
      args,
      cwd,
      timeoutMs: 10000,
      outputLimit: 4096,
    });
    uncertain = result.state === "cleanup-uncertain";
    if (result.state !== "exited" || result.code !== 0)
      throw new Error("version probe failed");
    const output = result.stdout.toString("utf8").trim();
    image.probe = probeKey(args, output);
    return output;
  } finally {
    if (!uncertain) await rm(cwd, { recursive: true, force: true });
  }
}
