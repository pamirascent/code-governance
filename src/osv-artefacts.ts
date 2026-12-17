import { basename } from "node:path";
import { isSafeRelativePath } from "./adapter-envelope.js";
export const osvLockfileNames: readonly string[] = [
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "requirements.txt",
  "poetry.lock",
  "Pipfile.lock",
  "Gemfile.lock",
  "Cargo.lock",
  "go.mod",
  "composer.lock",
  "pom.xml",
];
const sbomPattern = /\.(?:cdx|spdx)\.json$/;

export type OsvArtefactKind = "lockfile" | "sbom";
/** Kind of a supported artefact path, or `undefined` when unsupported. */
export function osvArtefactKind(path: string): OsvArtefactKind | undefined {
  if (!isSafeRelativePath(path) || path.startsWith("-")) return undefined;
  const name = basename(path);
  if (osvLockfileNames.includes(name)) return "lockfile";
  return sbomPattern.test(name) ? "sbom" : undefined;
}
