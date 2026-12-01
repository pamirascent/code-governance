// The buildproveship-code-quality and buildproveship-rules skills ship in this package; every repo keeps a
// byte-identical copy of each under skills/ plus a .claude/skills loader stub, and names both in AGENTS.md and
// CLAUDE.md. `buildproveship-guardrails sync` writes the copies; the `skill-drift` rule fails when one differs.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const skillName = "buildproveship-code-quality";
// The owner's design and product rules, the shared memory every agent loads (owner request, 29 Nov 2026).
const rulesSkillName = "buildproveship-rules";
const skillNames = [skillName, rulesSkillName];
// The skill was named releaseready-code-quality until the 23 Nov 2026 rename to BuildProveShip. The old name keeps
// loading through an alias stub; the old copy under skills/ is removed by sync and reported by skill-drift.
const oldSkillName = "releaseready-code-quality";
const oldSkillDir = `skills/${oldSkillName}`;
const oldStubPath = `.claude/skills/${oldSkillName}/SKILL.md`;
const skillDir = `skills/${skillName}`;
// The no-bypass block (owner CI decision, 1 Dec 2026, RRDPLAT-187): a Claude Code PreToolUse hook that refuses commands
// skipping the git hooks. The script is copied byte for byte; settings.json keeps the repo's other settings and gains
// the template's hook entries; AGENTS.md and CLAUDE.md carry the rule text.
const noBypassPath = ".claude/hooks/no-bypass.js";
const settingsPath = ".claude/settings.json";
const RULES_HEADING = "## Git hooks are the gate (all agents)";

/** @param {string} relativePath a file in this package */
function packageFile(relativePath) {
  return readFile(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

/** The shared rule section, from templates/AGENTS.md: its heading up to the next `## ` heading. */
async function rulesBlock() {
  const text = await packageFile("templates/AGENTS.md");
  const start = text.indexOf(RULES_HEADING);
  const end = text.indexOf("\n## ", start + 1);
  return `${text.slice(start, end === -1 ? undefined : end).trimEnd()}\n`;
}

/** @param {string | undefined} text @returns {{ hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] } }} */
function parseSettings(text) {
  try {
    return JSON.parse(text ?? "{}");
  } catch {
    return {};
  }
}

/**
 * @param {ReturnType<typeof parseSettings>} settings
 * @param {{ matcher?: string; hooks?: { command?: string }[] }} entry
 */
function hasHookEntry(settings, entry) {
  return (settings.hooks?.PreToolUse ?? []).some(
    (have) =>
      have.matcher === entry.matcher &&
      (entry.hooks ?? []).every((hook) =>
        (have.hooks ?? []).some((h) => h.command === hook.command),
      ),
  );
}

/** @returns {Promise<NonNullable<NonNullable<ReturnType<typeof parseSettings>["hooks"]>["PreToolUse"]>>} */
async function settingsEntries() {
  return (
    parseSettings(await packageFile("templates/claude-settings.json")).hooks
      ?.PreToolUse ?? []
  );
}

/**
 * @param {string} name
 * @returns {Promise<Map<string, string>>} repo-relative path → content of the published skill
 */
async function publishedSkill(name) {
  const packageSkillDir = fileURLToPath(
    new URL(`../skill/${name}/`, import.meta.url),
  );
  /** @type {Map<string, string>} */
  const files = new Map();
  const entries = await readdir(packageSkillDir, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries.filter((e) => e.isFile())) {
    const absolute = join(entry.parentPath, entry.name);
    const path = relative(packageSkillDir, absolute).split(sep).join("/");
    files.set(`skills/${name}/${path}`, await readFile(absolute, "utf8"));
  }
  return files;
}

/**
 * @param {string} name
 * @param {string} description the skill's frontmatter description
 */
function stub(name, description) {
  return `---
name: ${name}
description: ${description}
---

This is a loader stub. The skill lives at \`skills/${name}/SKILL.md\` (from the repo root), copied from
\`@pamirascent/code-governance\`. Read that file and its \`references/\` and follow them. Never edit the copy here or there:
change it in the config repo and run \`npx buildproveship-guardrails sync\`.
`;
}

/** @param {string} description the skill's frontmatter description */
function oldStub(description) {
  return `---
name: ${oldSkillName}
description: ${description}
---

This skill was renamed \`${skillName}\` (BuildProveShip rebrand, 23 Nov 2026). Read \`${skillDir}/SKILL.md\` (from the repo
root) and its \`references/\` and follow them. This alias keeps the old name loading; remove it once nothing refers to it.
`;
}

/**
 * @param {Map<string, string>} skill
 * @param {string} name
 */
function descriptionOf(skill, name) {
  const text = skill.get(`skills/${name}/SKILL.md`) ?? "";
  return /^description: (.*)$/m.exec(text)?.[1] ?? "";
}

/**
 * The files every repo must hold, with their exact content.
 *
 * @returns {Promise<Map<string, string>>}
 */
async function expectedFiles() {
  /** @type {Map<string, string>} */
  const files = new Map();
  for (const name of skillNames) {
    const skill = await publishedSkill(name);
    for (const [path, content] of skill) files.set(path, content);
    files.set(
      `.claude/skills/${name}/SKILL.md`,
      stub(name, descriptionOf(skill, name)),
    );
    if (name === skillName)
      files.set(oldStubPath, oldStub(descriptionOf(skill, name)));
  }
  files.set(noBypassPath, await packageFile("hooks/no-bypass.js"));
  return files;
}

/**
 * skill-drift: the repo's copies equal the published skills; AGENTS.md and CLAUDE.md point to both.
 *
 * @param {import("./rules.js").RepoFiles} repo
 * @returns {Promise<import("./rules.js").Finding[]>}
 */
export async function skillDrift(repo) {
  /** @type {import("./rules.js").Finding[]} */
  const findings = [];
  const expected = await expectedFiles();
  const present = new Set(repo.paths);
  for (const [path, content] of expected) {
    if (!present.has(path) || repo.read(path) !== content) {
      findings.push({
        rule: "skill-drift",
        path,
        line: 0,
        // The no-bypass copy is in its warn-only first release (RRDPLAT-187); the skills are errors.
        ...(path === noBypassPath
          ? { severity: /** @type {const} */ ("warning") }
          : {}),
        message: present.has(path)
          ? "differs from the skill published in @pamirascent/code-governance: run `npx buildproveship-guardrails sync`"
          : "missing: run `npx buildproveship-guardrails sync`",
      });
    }
  }
  const skillDirs = skillNames.map((name) => `skills/${name}/`);
  for (const path of repo.paths.filter((p) =>
    skillDirs.some((dir) => p.startsWith(dir)),
  )) {
    if (!expected.has(path)) {
      findings.push({
        rule: "skill-drift",
        path,
        line: 0,
        message:
          "not in the published skill: change the skill in the config repo, then run `npx buildproveship-guardrails sync`",
      });
    }
  }
  if (present.has(`${oldSkillDir}/SKILL.md`)) {
    findings.push({
      rule: "skill-drift",
      path: `${oldSkillDir}/SKILL.md`,
      line: 0,
      message: `renamed to ${skillDir}: run \`npx buildproveship-guardrails sync\` to remove the old copy`,
    });
  }
  const settings = present.has(settingsPath)
    ? parseSettings(repo.read(settingsPath))
    : {};
  for (const entry of await settingsEntries()) {
    if (!hasHookEntry(settings, entry)) {
      findings.push({
        rule: "skill-drift",
        path: settingsPath,
        line: 0,
        severity: /** @type {const} */ ("warning"),
        message:
          "must run the shared no-bypass PreToolUse hook (the block in templates/claude-settings.json of @pamirascent/code-governance): run `npx buildproveship-guardrails sync`",
      });
    }
  }
  const block = await rulesBlock();
  for (const doc of ["AGENTS.md", "CLAUDE.md"]) {
    if (present.has(doc) && !repo.read(doc).includes(block)) {
      findings.push({
        rule: "skill-drift",
        path: doc,
        line: 0,
        severity: /** @type {const} */ ("warning"),
        message: `must hold the "${RULES_HEADING.slice(3)}" section of templates/AGENTS.md exactly: run \`npx buildproveship-guardrails sync\``,
      });
    }
  }
  for (const doc of ["AGENTS.md", "CLAUDE.md"]) {
    const missing = skillNames
      .map((name) => `skills/${name}/SKILL.md`)
      .filter((path) => !present.has(doc) || !repo.read(doc).includes(path));
    if (missing.length > 0) {
      findings.push({
        rule: "skill-drift",
        path: doc,
        line: 0,
        message: `must exist and point to ${missing.join(" and ")} (the blocks in templates/${doc} of @pamirascent/code-governance)`,
      });
    }
  }
  return findings;
}

/**
 * Write the published skills and their loader stubs into `root`, replacing any older copy.
 *
 * @param {string} root
 * @returns {Promise<string[]>} the paths written
 */
export async function syncSkill(root) {
  const expected = await expectedFiles();
  for (const name of skillNames)
    await rm(join(root, `skills/${name}`), { recursive: true, force: true });
  await rm(join(root, oldSkillDir), { recursive: true, force: true });
  for (const [path, content] of expected) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  const written = [...expected.keys()];
  const settings = existsSync(join(root, settingsPath))
    ? parseSettings(await readFile(join(root, settingsPath), "utf8"))
    : {};
  settings.hooks ??= {};
  settings.hooks.PreToolUse ??= [];
  for (const entry of await settingsEntries())
    if (!hasHookEntry(settings, entry)) settings.hooks.PreToolUse.push(entry);
  await writeFile(
    join(root, settingsPath),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  written.push(settingsPath);
  const block = await rulesBlock();
  for (const doc of ["AGENTS.md", "CLAUDE.md"]) {
    const path = join(root, doc);
    if (!existsSync(path)) continue;
    const text = await readFile(path, "utf8");
    if (text.includes(block)) continue;
    // Replace an older copy of the section, else append.
    const start = text.indexOf(RULES_HEADING);
    const next = start === -1 ? -1 : text.indexOf("\n## ", start + 1);
    const updated =
      start === -1
        ? `${text.trimEnd()}\n\n${block}`
        : `${text.slice(0, start)}${block}${next === -1 ? "" : text.slice(next)}`;
    await writeFile(path, updated);
    written.push(doc);
  }
  return written;
}
