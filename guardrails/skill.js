// The buildproveship-code-quality and buildproveship-rules skills ship in this package; every repo keeps a
// byte-identical copy of each under skills/ plus a .claude/skills loader stub, and names both in AGENTS.md and
// CLAUDE.md. `buildproveship-guardrails sync` writes the copies; the `skill-drift` rule fails when one differs.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
  return [...expected.keys()];
}
