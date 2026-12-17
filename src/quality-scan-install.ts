import { verifiedImage, probeImage } from "./scan-session.js";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { LintEngineId } from "./lint-engines.js";
import { releaseAssets, releaseTrees } from "./scanner-pins.js";
import { swiftFile } from "./swift-adapter.js";
import { installZipTree } from "./tree-install.js";
import { trivyAdapterEngine } from "./trivy-adapter.js";

const exec = promisify(execFile);
const maxAssetBytes = 300 * 1024 * 1024;
const versionEnv = { LANG: "C", LC_ALL: "C", TZ: "UTC" };

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

export type Downloader = (url: string) => Promise<Uint8Array>;

const defaultDownloader: Downloader = async (url) => {
  if (!url.startsWith("https://")) throw new Error("https only");
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok)
    throw new Error(`download failed: ${String(response.status)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxAssetBytes) throw new Error("asset too large");
  return bytes;
};

export type InstallableEngine =
  | "gitleaks"
  | "trivy"
  | "osv"
  | "jscpd"
  | "ruff"
  | "pmd"
  | "checkstyle"
  | "detekt"
  | "ktlint"
  | "swiftlint"
  | "hadolint"
  | "tflint"
  | LintEngineId;

/**
 * Engines whose download is large enough to matter: `quality-scan-cli install`
 * fetches them only when the repository has tracked files they scan, so a
 * repository without Swift pays nothing for SwiftLint.
 */
export const installOnDemand: Partial<
  Record<InstallableEngine, (path: string) => boolean>
> = { swiftlint: (path) => swiftFile.test(path) };

export const installableEngines: readonly InstallableEngine[] = [
  "gitleaks",
  "trivy",
  "osv",
  "jscpd",
  "ruff",
  "pmd",
  "checkstyle",
  "detekt",
  "ktlint",
  "swiftlint",
  "shellcheck",
  "shfmt",
  "actionlint",
  "zizmor",
  "hadolint",
  "tflint",
];

export async function readFileNoFollow(path: string): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** True only when the file at `path` hashes to `expected`. */
export async function executableMatches(
  path: string,
  expected: string,
  buffered = true,
): Promise<boolean> {
  try {
    if (!buffered) {
      const handle = await open(
        resolve(path),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 512 * 1024 * 1024 || !stat.size)
          return false;
        const hash = createHash("sha256");
        for await (const chunk of handle.createReadStream({
          autoClose: false,
          highWaterMark: 65536,
          end: stat.size - 1,
        })) {
          if (!Buffer.isBuffer(chunk)) return false;
          hash.update(chunk);
        }
        return (
          (await handle.stat()).size === stat.size &&
          hash.digest("hex") === expected
        );
      } finally {
        await handle.close();
      }
    }
    await verifiedImage(resolve(path), expected, 134217728);
    return true;
  } catch {
    return false;
  }
}

/**
 * Download one official release asset, verify its sha256 and (for archives)
 * the extracted executable's sha256 against the pin, then place it in
 * `directory`. Anything unexpected throws before a file becomes executable.
 */
export async function installEngine(
  id: InstallableEngine,
  directory: string,
  download: Downloader = defaultDownloader,
): Promise<string> {
  if (id === "pmd") {
    const tree = releaseTrees.pmd;
    const archive = await download(tree.url);
    if (sha256(archive) !== tree.assetSha256)
      throw new Error("pmd: asset sha256 mismatch");
    return installZipTree({
      bytes: archive,
      member: tree.member,
      treeSha256: tree.treeSha256,
      target: join(directory, "pmd"),
    });
  }
  const asset = releaseAssets[id];
  const bytes = await download(asset.url);
  if (sha256(bytes) !== asset.assetSha256)
    throw new Error(`${id}: asset sha256 mismatch`);
  const work = await mkdtemp(join(tmpdir(), "quality-install-"));
  try {
    let binary: Uint8Array = bytes;
    if (asset.member !== null) {
      const zip = asset.url.endsWith(".zip");
      const archive = join(work, zip ? "asset.zip" : "asset.tgz");
      await writeFile(archive, bytes, { flag: "wx" });
      if (zip) await exec("unzip", ["-q", archive, asset.member, "-d", work]);
      else await exec("tar", ["-xf", archive, "-C", work, asset.member]);
      const extracted = join(work, asset.member);
      const info = await lstat(extracted);
      if (!info.isFile() || info.size > maxAssetBytes)
        throw new Error(`${id}: unexpected archive member`);
      binary = new Uint8Array(await readFileNoFollow(extracted));
    }
    if (sha256(binary) !== asset.binarySha256)
      throw new Error(`${id}: binary sha256 mismatch`);
    await mkdir(directory, { recursive: true });
    const target = join(directory, id);
    await writeFile(target, binary, { mode: 0o700 });
    await chmod(target, 0o700);
    return target;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function execVersionOutput(
  command: string,
  args: readonly string[],
  timeout = 10000,
): Promise<string> {
  const pinned = await probeImage(command, args);
  if (pinned !== undefined) return pinned;
  const { stdout } = await exec(command, args, { env: versionEnv, timeout });
  return stdout.trim();
}

/**
 * The adapter wants the exact trimmed `--version` output. Trivy appends its
 * embedded check-bundle digest after the version line, so read it once under
 * the same scrubbed environment and insist the first line is the pinned version.
 */
export async function trivyVersionOutput(executable: string): Promise<string> {
  const output = await execVersionOutput(executable, ["--version"]);
  if (output.split("\n")[0] !== `Version: ${trivyAdapterEngine.version}`)
    throw new Error("unexpected trivy version");
  return output;
}

/** Read `--version` once under the scrubbed environment and insist it names the pinned version. */
export async function lintVersionOutput(
  executable: string,
  expectedVersion: string,
): Promise<string> {
  const output = await execVersionOutput(executable, ["--version"]);
  if (!output.includes(expectedVersion))
    throw new Error("unexpected engine version");
  return output;
}

/** `--version` of a verified jar under the scrubbed environment; it must name the pinned version. */
export async function jarVersionOutput(
  java: string,
  jar: string,
  expectedVersion: string,
): Promise<string> {
  const output = await execVersionOutput(
    java,
    ["-jar", jar, "--version"],
    20000,
  );
  if (!output.includes(expectedVersion))
    throw new Error("unexpected engine version");
  return output;
}
