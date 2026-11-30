/**
 * Branch names follow the Jira ticket (owner rule, 30 Nov 2026, RRDPLAT-181): `feature/RRDSCRUM-99-demo`, with
 * `bugfix/` and `hotfix/` for the other branch types Jira offers. The same three values are written into the shell
 * step of reusable-ci.yml, reusable-branch-name.yml and pr.yml; test/branch-name.test.js fails if any copy differs.
 */

/** A Jira branch: type, ticket key, then an optional slug. */
export const BRANCH_PATTERN =
  "^(feature|bugfix|hotfix)/[A-Z][A-Z0-9]+-[0-9]+(-[A-Za-z0-9._-]+)?$";
/** Dependency bots name their own branches. */
export const EXEMPT_PATTERN = "^(renovate|dependabot)/";
/** Pull requests opened before this (midnight 1 Dec 2026, Hong Kong time) keep their old branch names. */
export const GRANDFATHER_CUTOFF = "2026-11-30T16:00:00Z";

/**
 * @param {string} name a branch name without `refs/heads/`
 * @returns {boolean} whether the name is allowed for a new branch
 */
export function isAllowedBranch(name) {
  return (
    new RegExp(EXEMPT_PATTERN).test(name) ||
    new RegExp(BRANCH_PATTERN).test(name)
  );
}

/** @param {string} name */
export function branchNameError(name) {
  return `branch "${name}" is not named after its Jira ticket. Use feature/<KEY>-<number>-<short-name>, for example feature/RRDSCRUM-99-demo (bugfix/ and hotfix/ also work). Rename it: git branch -m feature/<KEY>-<number>-<short-name>`;
}
