import { matches, skillCopies, testGlobs } from "./shared.js";

// Reviewed copy policy. Human review actions and evidence summaries remain valid.
const claims = [
  /\b(?:approved for release|cleared to ship|safe to release|green light to ship|release approved)\b/iu,
  /\b(?:buildproveShip|release\s*ready|bps)\s+(?:has\s+|will\s+|automatically\s+)?(?:approves?|approved|authori[sz]es?|clears?|cleared|signs off on)\b/iu,
  /\b(?:approved|authori[sz]ed|cleared|signed off) by (?:buildproveship|release\s*ready|bps)\b/iu,
];

/** @param {string} copy */
function impliesApproval(copy) {
  const text = copy.replace(/<[^<>]{1,200}>/gu, " ").replace(/\s+/gu, " ");
  const neutral = text
    .replace(
      /\b(?:release approved|approved for release|cleared to ship) by (?:the )?(?:owner|reviewer|human)\b/giu,
      "",
    )
    .replace(
      /\b(?:not|never) (?:approved|cleared|signed off|authorized) by\b/giu,
      "",
    );
  return claims.some((pattern) =>
    pattern.test(
      neutral.replace(
        /\b(?:not|never) (?:approved for release|cleared to ship|safe to release)\b/giu,
        "",
      ),
    ),
  );
}

/** @param {unknown} input */
function record(input) {
  return input && typeof input === "object" && !Array.isArray(input)
    ? /** @type {Record<string,unknown>} */ (input)
    : {};
}

/** Machine-readable evidence on list, table and repeated-card proposals.
 * @param {unknown} input */
function resilienceErrors(input) {
  const screen = record(input);
  if (
    !["list", "table", "repeated-card", "cards"].includes(
      String(screen.kind ?? screen.type).toLowerCase(),
    )
  )
    return [];
  const states = Array.isArray(screen.states)
    ? screen.states.map((value) => String(value).toLowerCase())
    : [];
  const errors = [];
  for (const state of ["empty", "many", "long text"])
    if (!states.includes(state)) errors.push(state);
  if (screen.totalCount !== true) errors.push("total count");
  if (screen.search !== true && screen.filter !== true)
    errors.push("search or filter");
  if (screen.pagination !== true && screen.virtualization !== true)
    errors.push("pagination or virtualization");
  const stress = record(screen.stress);
  if (!Number.isSafeInteger(stress.rows) || Number(stress.rows) < 2000)
    errors.push("2,000 rows");
  if (
    !Number.isSafeInteger(stress.titleLength) ||
    Number(stress.titleLength) < 300
  )
    errors.push("300-character titles");
  if (stress.width !== 390 || stress.horizontalOverflow !== false)
    errors.push("no overflow at 390px");
  if (stress.maxLines !== 1 && stress.maxLines !== 2)
    errors.push("at most two lines");
  return errors;
}

/** @type {import("./shared.js").Rule} */
export function screenPolicy(repo, config) {
  const paths = config.designSystem?.paths ?? [];
  /** @type {import("./shared.js").Finding[]} */
  const findings = [];
  for (const path of repo.paths) {
    if (
      !matches(path, paths) ||
      matches(path, testGlobs) ||
      matches(path, skillCopies) ||
      !matches(path, "**/*.{ts,tsx,js,jsx,html,md,json,vue,svelte}")
    )
      continue;
    const source = repo.read(path);
    if (impliesApproval(source))
      findings.push({
        rule: "release-approval-copy",
        path,
        line: 0,
        message: "Show evidence and leave the release decision to a person.",
      });
    if (!path.endsWith(".json")) continue;
    try {
      const value = JSON.parse(source);
      const screens = Array.isArray(value)
        ? value
        : Array.isArray(value?.screens)
          ? value.screens
          : [value];
      for (const screen of screens) {
        const errors = resilienceErrors(screen);
        if (errors.length)
          findings.push({
            rule: "data-resilience",
            path,
            line: 0,
            message: "Missing screen evidence for " + errors.join(", "),
          });
      }
    } catch {
      findings.push({
        rule: "data-resilience",
        path,
        line: 0,
        message: "Invalid screen JSON",
      });
    }
  }
  return findings;
}
