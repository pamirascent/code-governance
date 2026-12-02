/**
 * Trunk-based development (owner, 2 Dec 2026, RRDPLAT-190): `main` is the only long-lived branch. Work happens on one
 * short-lived branch per Jira ticket (owner rule, 30 Nov 2026, RRDPLAT-181): `feature/RRDSCRUM-99-demo`, with `bugfix/`
 * and `hotfix/` for the other branch types Jira offers. Releases are tags on `main`, never branches. The pre-push hook
 * is the gate (owner CI decision, 1 Dec 2026, RRDPLAT-187), and the org ruleset "branch names - all repos" uses the
 * same pattern on GitHub.
 */

/** A Jira branch: type, ticket key, then an optional slug. */
const BRANCH_PATTERN =
  "^(feature|bugfix|hotfix)/[A-Z][A-Z0-9]+-[0-9]+(-[A-Za-z0-9._-]+)?$";
/** Dependency bots name their own branches. */
const EXEMPT_PATTERN = "^(renovate|dependabot)/";
/** Long-lived branches that trunk-based development replaces with `main`, tags and feature flags. */
const LONG_LIVED_PATTERN =
  "^(master|trunk|develop|development|dev|integration|qa|test|uat|stage|staging|preprod|prod|production|live|release|releases|env)([/_-].*)?$";
/**
 * A release tag: `v1.2.3`, or `<package>@1.2.3` in a repo that publishes several packages (`@buildproveship/ui-web@2.0.0`).
 * An optional pre-release suffix (`-rc.1`) is allowed.
 */
const TAG_PATTERN =
  "^(v|(@[a-z0-9-]+/)?[a-z0-9][a-z0-9.-]*@)[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.-]+)?$";
/** The oldest commit a branch may still carry that `main` does not have (short-lived branches). */
export const MAX_BRANCH_AGE_DAYS = 7;

/**
 * @param {string} name a branch name without `refs/heads/`
 * @returns {boolean} whether the name is allowed for a pushed branch
 */
export function isAllowedBranch(name) {
  return (
    new RegExp(EXEMPT_PATTERN).test(name) ||
    new RegExp(BRANCH_PATTERN).test(name)
  );
}

/**
 * @param {string} name a branch name without `refs/heads/`
 * @returns {boolean} whether the name is an environment, release or other long-lived branch
 */
export function isLongLivedBranch(name) {
  return new RegExp(LONG_LIVED_PATTERN, "i").test(name);
}

/**
 * @param {string} name a tag name without `refs/tags/`
 * @returns {boolean} whether the name is a release tag
 */
export function isReleaseTag(name) {
  return new RegExp(TAG_PATTERN).test(name);
}

/** @param {string} name */
export function branchNameError(name) {
  if (isLongLivedBranch(name)) {
    return `"${name}" is a long-lived branch, and main is the only one (trunk-based development, RRDPLAT-190). Releases are tags on main (vX.Y.Z), environments deploy a tag, and unfinished work hides behind a feature flag. Work on feature/<KEY>-<number>-<short-name> and merge it into main.`;
  }
  return `branch "${name}" is not named after its Jira ticket. Use feature/<KEY>-<number>-<short-name>, for example feature/RRDSCRUM-99-demo (bugfix/ and hotfix/ also work). Rename it: git branch -m feature/<KEY>-<number>-<short-name>`;
}

/** @param {string} name */
export function tagNameError(name) {
  return `tag "${name}" is not a release tag. Tag main with vX.Y.Z, or <package>@X.Y.Z in a repo that publishes several packages (trunk-based development, RRDPLAT-190).`;
}
