// Symlink-safe filesystem helpers for `buildproveship-guardrails sync`.
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, join, sep } from "node:path";

/** @param {string} target */
async function lstatOrNull(target) {
  try {
    return await lstat(target);
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Refuse to delete or write through symlinked sync directories (including dangling symlinks),
 * unless `relativePath` is `skills` resolving directly to this package's canonical `skills/` directory.
 *
 * @param {string} canonicalRoot
 * @param {string} root
 * @param {string} relativePath
 * @param {string} [allowedExternalRealpath]
 */
async function assertSafeSyncTarget(
  canonicalRoot,
  root,
  relativePath,
  allowedExternalRealpath,
) {
  const candidate = join(root, relativePath);
  const stats = await lstatOrNull(candidate);
  if (!stats) return;
  /** @type {string} */
  let resolved;
  try {
    resolved = await realpath(candidate);
  } catch {
    throw new Error(
      `refusing to sync across unresolved symlink "${relativePath}" in ${root}`,
    );
  }
  if (allowedExternalRealpath && resolved === allowedExternalRealpath) return;
  if (
    stats.isSymbolicLink() ||
    (resolved !== canonicalRoot &&
      !resolved.startsWith(`${canonicalRoot}${sep}`))
  ) {
    throw new Error(
      `refusing to sync across symlinked path "${relativePath}" in ${root} (resolves to ${resolved})`,
    );
  }
}

/**
 * Walk every path segment of `relativePath` to ensure neither intermediate directories
 * nor the leaf destination is a symlink or escapes `canonicalRoot`.
 *
 * @param {string} canonicalRoot
 * @param {string} root
 * @param {string} relativePath
 * @param {string} [allowedExternalRealpath]
 */
export async function assertSafeSyncPath(
  canonicalRoot,
  root,
  relativePath,
  allowedExternalRealpath,
) {
  if (relativePath.startsWith("/")) {
    throw new Error(`refusing absolute sync path "${relativePath}"`);
  }
  const parts = relativePath.split("/").filter(Boolean);
  if (parts.includes("..")) {
    throw new Error(`refusing parent-traversal sync path "${relativePath}"`);
  }
  for (let i = 0; i < parts.length; i += 1) {
    const prefix = parts.slice(0, i + 1).join("/");
    await assertSafeSyncTarget(
      canonicalRoot,
      root,
      prefix,
      prefix === "skills" ? allowedExternalRealpath : undefined,
    );
  }
}

/**
 * Create parent directories safely and write `content` without following symlinks (`O_NOFOLLOW`).
 *
 * @param {string} canonicalRoot
 * @param {string} root
 * @param {string} relativePath
 * @param {string} content
 */
export async function writeSafeSyncFile(
  canonicalRoot,
  root,
  relativePath,
  content,
) {
  await assertSafeSyncPath(canonicalRoot, root, relativePath);
  const fullPath = join(root, relativePath);
  await mkdir(dirname(fullPath), { recursive: true });
  await assertSafeSyncPath(canonicalRoot, root, relativePath);
  const handle = await open(
    fullPath,
    fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      fsConstants.O_TRUNC |
      (fsConstants.O_NOFOLLOW ?? 0),
    0o644,
  );
  try {
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
}
