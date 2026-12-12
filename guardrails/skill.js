// The buildproveship-code-quality, buildproveship-rules, and optional specialized skills ship in this package under
// skills/; every consumer repo keeps a byte-identical copy of its configured skills under skills/ plus a
// .claude/skills loader stub, and names the two core skills in AGENTS.md and CLAUDE.md. `buildproveship-guardrails
// sync` writes the copies; the `skill-drift` rule fails when one differs.
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
} from "node:fs/promises";
import { constants as fsConstants, existsSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const packageRoot = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const skillName = "buildproveship-code-quality";
// The owner's design and product rules, the shared memory every agent loads (owner request, 29 Nov 2026).
const rulesSkillName = "buildproveship-rules";
const coreSkillNames = [skillName, rulesSkillName];
// The skill was named releaseready-code-quality until the 23 Nov 2026 rename to BuildProveShip. Nothing loads the old
// name any more (RRDSCRUM-944): sync removes its copy and its alias stub, and skill-drift reports either one.
const oldSkillName = "releaseready-code-quality";
const oldDesignSkillName = "releaseready-design-guardrails";
const oldPaths = [
  `skills/${oldSkillName}/SKILL.md`,
  `.claude/skills/${oldSkillName}/SKILL.md`,
];
const oldDesignPaths = [
  `skills/${oldDesignSkillName}/SKILL.md`,
  `.claude/skills/${oldDesignSkillName}/SKILL.md`,
];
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

/**
 * @returns {Promise<{ skills: { name: string; pack: string }[] }>}
 */
async function loadCatalog() {
  return JSON.parse(await packageFile("skills/catalog.json"));
}

/**
 * Resolve the ordered list of canonical skills to sync/check.
 *
 * @param {{ include?: readonly string[]; pack?: string }} [options]
 * @returns {Promise<string[]>}
 */
export async function resolveSkillNames(options = {}) {
  const catalog = await loadCatalog();
  const known = new Map(catalog.skills.map((entry) => [entry.name, entry]));
  const selected = new Set(coreSkillNames);
  if (options.pack) {
    const validPacks = new Set(["core", "design", "lessons", "agents", "all"]);
    if (!validPacks.has(options.pack)) {
      throw new Error(
        `unknown skill pack "${options.pack}" (use core, design, lessons, agents, or all)`,
      );
    }
    for (const entry of catalog.skills) {
      if (options.pack === "all" || entry.pack === options.pack) {
        selected.add(entry.name);
      }
    }
  }
  for (const name of options.include ?? []) {
    if (!known.has(name)) {
      throw new Error(
        `unknown skill "${name}" in @pamirascent/code-governance`,
      );
    }
    selected.add(name);
  }
  return [...selected];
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
    new URL(`../skills/${name}/`, import.meta.url),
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
description: ${JSON.stringify(description)}
---

This is a loader stub. The skill lives at \`skills/${name}/SKILL.md\` (from the repo root), copied from
\`@pamirascent/code-governance\`. Read that file and its \`references/\` and follow them. Never edit the copy here or there:
change it in the config repo and run \`npx buildproveship-guardrails sync\`.
`;
}

/**
 * @param {Map<string, string>} skill
 * @param {string} name
 */
function descriptionOf(skill, name) {
  const text = skill.get(`skills/${name}/SKILL.md`) ?? "";
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) return "";
  try {
    const parsed = parseYaml(match[1]);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "description" in parsed &&
      typeof parsed.description === "string"
    ) {
      return parsed.description.replace(/\s+/g, " ").trim();
    }
  } catch {
    // Fall back to line scan if frontmatter is malformed.
  }
  return /^description: (.*)$/m.exec(text)?.[1]?.trim() ?? "";
}

/**
 * The files every repo must hold, with their exact content.
 *
 * @param {readonly string[]} selectedSkills
 * @returns {Promise<Map<string, string>>}
 */
async function expectedFiles(selectedSkills) {
  /** @type {Map<string, string>} */
  const files = new Map();
  for (const name of selectedSkills) {
    const skill = await publishedSkill(name);
    for (const [path, content] of skill) files.set(path, content);
    files.set(
      `.claude/skills/${name}/SKILL.md`,
      stub(name, descriptionOf(skill, name)),
    );
  }
  files.set(noBypassPath, await packageFile("hooks/no-bypass.js"));
  return files;
}

/**
 * skill-drift: the repo's copies equal the published skills; AGENTS.md and CLAUDE.md point to both.
 *
 * @param {import("./rules.js").RepoFiles} repo
 * @param {{ skills?: { include?: string[] } }} [config]
 * @returns {Promise<import("./rules.js").Finding[]>}
 */
export async function skillDrift(repo, config = {}) {
  /** @type {import("./rules.js").Finding[]} */
  const findings = [];
  const selectedSkills = await resolveSkillNames({
    ...(config.skills?.include ? { include: config.skills.include } : {}),
  });
  const expected = await expectedFiles(selectedSkills);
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
  const skillDirs = selectedSkills.map((name) => `skills/${name}/`);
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
  for (const path of oldPaths.filter((p) => present.has(p))) {
    findings.push({
      rule: "skill-drift",
      path,
      line: 0,
      message: `renamed to ${skillDir}: run \`npx buildproveship-guardrails sync\` to remove the old copy`,
    });
  }
  for (const path of oldDesignPaths.filter((p) => present.has(p))) {
    findings.push({
      rule: "skill-drift",
      path,
      line: 0,
      severity: /** @type {const} */ ("warning"),
      message:
        "retired design alias: run `npx buildproveship-guardrails sync` to remove it and use skills/buildproveship-design-guardrails",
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
    const missing = coreSkillNames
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
async function assertSafeSyncPath(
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
async function writeSafeSyncFile(canonicalRoot, root, relativePath, content) {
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

/**
 * Write the published skills and their loader stubs into `root`, replacing any older copy.
 *
 * @param {string} root
 * @param {{ include?: readonly string[]; pack?: string }} [options]
 * @returns {Promise<string[]>} the paths written
 */
export async function syncSkill(root, options = {}) {
  /** @type {string[]} */
  let configuredInclude = [];
  const configPath = join(root, "buildproveship-guardrails.json");
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(await readFile(configPath, "utf8"));
      if (Array.isArray(parsed?.skills?.include)) {
        configuredInclude = parsed.skills.include.filter(
          (/** @type {unknown} */ item) => typeof item === "string",
        );
      }
    } catch {
      // Malformed config will be reported by loadConfig during check.
    }
  }
  const selectedSkills = await resolveSkillNames({
    include: [...configuredInclude, ...(options.include ?? [])],
    ...(options.pack ? { pack: options.pack } : {}),
  });
  const expected = await expectedFiles(selectedSkills);
  const canonicalRoot = existsSync(root) ? await realpath(root) : resolve(root);
  const rootSkills = join(root, "skills");
  const canonicalRootSkills = existsSync(rootSkills)
    ? await realpath(rootSkills)
    : "";
  const canonicalPackageSkills = await realpath(join(packageRoot, "skills"));
  for (const dir of ["skills", ".claude/skills", ".claude/hooks"]) {
    await assertSafeSyncPath(
      canonicalRoot,
      root,
      dir,
      dir === "skills" ? canonicalPackageSkills : undefined,
    );
  }
  const isSelf =
    canonicalRoot === packageRoot ||
    canonicalRootSkills === canonicalPackageSkills;
  if (!isSelf) {
    for (const name of selectedSkills) {
      await assertSafeSyncPath(
        canonicalRoot,
        root,
        `skills/${name}`,
        canonicalPackageSkills,
      );
      await rm(join(root, `skills/${name}`), { recursive: true, force: true });
    }
    for (const dir of [
      `skills/${oldSkillName}`,
      `.claude/skills/${oldSkillName}`,
      `skills/${oldDesignSkillName}`,
      `.claude/skills/${oldDesignSkillName}`,
    ]) {
      await assertSafeSyncPath(
        canonicalRoot,
        root,
        dir,
        canonicalPackageSkills,
      );
      await rm(join(root, dir), { recursive: true, force: true });
    }
  }
  /** @type {string[]} */
  const written = [];
  for (const [path, content] of expected) {
    if (isSelf && path.startsWith("skills/")) continue;
    await writeSafeSyncFile(canonicalRoot, root, path, content);
    written.push(path);
  }
  await assertSafeSyncPath(canonicalRoot, root, settingsPath);
  const settings = existsSync(join(root, settingsPath))
    ? parseSettings(await readFile(join(root, settingsPath), "utf8"))
    : {};
  settings.hooks ??= {};
  settings.hooks.PreToolUse ??= [];
  for (const entry of await settingsEntries())
    if (!hasHookEntry(settings, entry)) settings.hooks.PreToolUse.push(entry);
  await writeSafeSyncFile(
    canonicalRoot,
    root,
    settingsPath,
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  written.push(settingsPath);
  const block = await rulesBlock();
  for (const doc of ["AGENTS.md", "CLAUDE.md"]) {
    await assertSafeSyncPath(canonicalRoot, root, doc);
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
    await writeSafeSyncFile(canonicalRoot, root, doc, updated);
    written.push(doc);
  }
  return written;
}
