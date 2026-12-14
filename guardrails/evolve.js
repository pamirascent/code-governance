import { constants, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { assertSafeSyncPath } from "./sync-fs.js";

/** @param {string} value */
function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function catalog() {
  const root = await realpath(join(import.meta.dirname, ".."));
  /** @param {string} path */
  async function read(path) {
    await assertSafeSyncPath(root, root, path);
    const file = await open(
      join(root, path),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      return await file.readFile("utf8");
    } finally {
      await file.close();
    }
  }
  const lessons = await read(
    "skills/curate-agent-lessons/references/lessons.md",
  );
  const schema = JSON.parse(await read("guardrails/config.schema.json"));
  /** @type {Set<string>} */
  const covered = new Set(schema.properties.allow.items.properties.rule.enum);
  let last = 0;
  for (const m of lessons.matchAll(/^## (BPS-LESSON-(\d+)) v\d+: (.+)$/gm)) {
    last = Math.max(last, Number(m[2]));
    covered.add(slug(m[1] ?? ""));
    const title = m[3] ?? "";
    covered.add(slug(title));
    covered.add(slug(title.replace(/\s*\(AR-\d+\)$/, "")));
    for (const ar of title.matchAll(/AR-\d+/g)) covered.add(slug(ar[0]));
  }
  return { last, covered };
}

/** @typedef {{kind?:unknown, id?:unknown, repo?:unknown, pattern?:unknown, resolved?:unknown, merged?:unknown, branch?:unknown, lesson?:unknown, rule?:unknown}} Signal */
/** @param {Signal} row */
function eligible(row) {
  return (
    row.kind === "design-audit" ||
    (row.kind === "copilot" && row.resolved === true) ||
    (row.kind === "bugfix" &&
      row.merged === true &&
      typeof row.branch === "string" &&
      /^bugfix\/.+/.test(row.branch))
  );
}

/** @param {unknown} input @param {Awaited<ReturnType<typeof catalog>>} registry */
export function harvest(input, { last, covered }) {
  if (!Array.isArray(input) || input.length > 2000)
    throw new Error("Expected up to 2000 signals");
  /** @type {Map<string, Set<string>>} */
  const groups = new Map();
  for (const row of /** @type {Signal[]} */ (input)) {
    if (!row || !eligible(row)) continue;
    const { repo, id, pattern } = row;
    if (
      typeof repo !== "string" ||
      !/^buildproveship\/[a-z0-9_.-]{1,100}$/i.test(repo) ||
      typeof id !== "string" ||
      !/^[-A-Za-z0-9_:]{1,128}$/.test(id) ||
      typeof pattern !== "string" ||
      !/^([a-zA-Z]{2,16}[- _]){1,7}[a-zA-Z]{2,16}$/.test(pattern)
    )
      continue;
    const key = slug(pattern);
    if (
      [key, row.lesson, row.rule].some(
        (value) => typeof value === "string" && covered.has(slug(value)),
      )
    )
      continue;
    const ids = groups.get(key) ?? new Set();
    ids.add([repo.toLowerCase(), row.kind, id].join("/"));
    groups.set(key, ids);
  }
  const proposals = [];
  for (const pattern of [...groups.keys()].sort()) {
    const count = groups.get(pattern)?.size ?? 0;
    if (count < 2) continue;
    const lesson = "BPS-LESSON-" + String(++last).padStart(3, "0");
    proposals.push({
      lesson,
      pattern,
      count,
      correction:
        "Prevent " +
        pattern.replaceAll("-", " ") +
        ". Verify the failing case and its safe counterpart before adoption.",
      ruleTemplate: `export function detect(node, report) {
  // Replace matchesUnsafeSyntax with a narrow TypeScript AST predicate.
  if (matchesUnsafeSyntax(node)) report({ rule: "${pattern}", severity: "warning", node });
}`,
      regression: `test("${pattern}", () => {
  assert.deepEqual(scan(unsafeFixture), ["${pattern}"]);
  assert.deepEqual(scan(safeFixture), []);
});`,
    });
  }
  return proposals;
}

/** @param {ReturnType<typeof harvest>} proposals */
export function markdown(proposals) {
  return (
    [
      "# Draft Evolution Proposal",
      "Pending Coordinator review and NEMO owner approval.",
      ...proposals.map((p) =>
        [
          "## " + p.lesson + " — " + p.pattern,
          String(p.count) + " distinct signals. " + p.correction,
          "```js\n" + p.ruleTemplate + "\n```",
          "```js\n" + p.regression + "\n```",
        ].join("\n\n"),
      ),
    ].join("\n\n") + "\n"
  );
}
