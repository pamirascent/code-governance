import { isReleaseTag, tagNameError } from "./branch-name.js";
import { reportTime } from "./run.js";

const BUDGET_SECONDS = 2;
const ZERO_SHA = /^0+$/;

/**
 * Thin industry-standard pre-push hook (< 2 s): blocks direct pushes to `main` and protects immutable release tags
 * (cannot delete, move, or push non-semver tags). Full lint, typecheck, guardrails, and tests run in GitHub Actions
 * Cloud CI and are enforced by GitHub Branch Protection (RRDPLAT-533). `refs` is what git writes to the hook's stdin:
 * "<local ref> <local sha> <remote ref> <remote sha>" per line.
 * @param {string} _root the repo root
 * @param {string} refs
 */
export function prePush(_root, refs) {
  const startedAt = Date.now();
  const pushes = refs
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [, localSha = "", remoteRef = "", remoteSha = ""] = line.split(" ");
      return { localSha, remoteRef, remoteSha };
    });

  if (pushes.some((push) => push.remoteRef === "refs/heads/main")) {
    console.error(
      "pre-push: direct pushes to main are blocked. Push a branch and open a pull request.",
    );
    return 1;
  }

  // Release tags never move and are never deleted: an environment runs exactly the commit its tag named (RRDPLAT-190).
  for (const { localSha, remoteRef, remoteSha } of pushes) {
    if (!remoteRef.startsWith("refs/tags/")) continue;
    const tag = remoteRef.replace(/^refs\/tags\//, "");
    if (ZERO_SHA.test(localSha)) {
      console.error(
        `pre-push: release tag "${tag}" cannot be deleted. Fix forward with a new patch tag.`,
      );
      return 1;
    }
    if (!ZERO_SHA.test(remoteSha)) {
      console.error(
        `pre-push: tag "${tag}" already exists and release tags never move. Fix forward with a new patch tag.`,
      );
      return 1;
    }
    if (!isReleaseTag(tag)) {
      console.error(`pre-push: ${tagNameError(tag)}`);
      return 1;
    }
  }

  reportTime("pre-push", startedAt, BUDGET_SECONDS);
  return 0;
}
