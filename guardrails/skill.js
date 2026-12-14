import {
  parseSettings,
  hasHookEntry,
  migrateHook,
  verifyCopy,
  settingsEntries,
} from "./hook-settings.js";
import { assertSafeSyncPath, writeSafeSyncFile } from "./sync-fs.js";
// The buildproveship-code-quality, buildproveship-rules, and optional specialized skills ship in this package under
// skills/; every consumer repo keeps a byte-identical copy of its configured skills under skills/ and names the two
// core skills in AGENTS.md and CLAUDE.md. `buildproveship-guardrails sync` writes the copies into skills/ and cleans
// duplicate .claude/skills/ copies; the `skill-drift` rule fails when a copy differs or a duplicate remains.
import {
  lstat,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
} from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const skillName = "buildproveship-code-quality";
// The owner's design and product rules, the shared memory every agent loads (owner request, 29 Nov 2026).
const rulesSkillName = "buildproveship-rules";
const coreSkillNames = [skillName, rulesSkillName];
// The skill was named releaseready-code-quality until the 23 Nov 2026 rename to BuildProveShip. Nothing loads the old
// name any more (RRDSCRUM-944): sync removes its copy and its alias stub, and skill-drift reports either one.
const oldSkillName = "releaseready-code-quality";
const oldDesignSkillName = "releaseready-design-guardrails";
const oldSkillPrefixes = [
  `skills/${oldSkillName}/`,
  `.claude/skills/${oldSkillName}/`,
];
const oldDesignPrefixes = [
  `skills/${oldDesignSkillName}/`,
  `.claude/skills/${oldDesignSkillName}/`,
];
const skillDir = `skills/${skillName}`;
// The no-bypass block (owner CI decision, 1 Dec 2026, RRDPLAT-187): a Claude Code PreToolUse hook that refuses commands
// skipping the git hooks. The package supplies the executable and settings.json keeps the repo's other settings and gains
// the template's hook entries; AGENTS.md and CLAUDE.md carry the rule text.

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
 * The canonical skill files every repo must hold under `skills/`.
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
  }

  return files;
}

/**
 * Recursively verify a managed `.claude/skills/<name>` directory has no symlinks before removing it.
 *
 * @param {string} canonicalRoot
 * @param {string} root
 * @param {string} relDir
 */
async function removeSafeClaudeSkillDir(canonicalRoot, root, relDir) {
  await assertSafeSyncPath(canonicalRoot, root, relDir);
  const full = join(root, relDir);
  let stats;
  try {
    stats = await lstat(full);
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }
    throw error;
  }
  if (stats.isDirectory()) {
    const entries = await readdir(full, {
      recursive: true,
      withFileTypes: true,
    });
    for (const entry of entries) {
      const entryFull = join(entry.parentPath, entry.name);
      const entryRel = relative(root, entryFull).split(sep).join("/");
      await assertSafeSyncPath(canonicalRoot, root, entryRel);
    }
  }
  await rm(full, { recursive: true, force: true });
}

/**
 * skill-drift: the repo's copies equal the published skills; AGENTS.md and CLAUDE.md point to both.
 *
 * @param {import("./shared.js").RepoFiles} repo
 * @param {{ skills?: { include?: string[] } }} [config]
 * @returns {Promise<import("./shared.js").Finding[]>}
 */
export async function skillDrift(repo, config = {}) {
  /** @type {import("./shared.js").Finding[]} */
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
  const catalog = await loadCatalog();
  const managedClaudePrefixes = catalog.skills.map(
    (entry) => `.claude/skills/${entry.name}/`,
  );
  for (const path of repo.paths.filter((p) =>
    managedClaudePrefixes.some((prefix) => p.startsWith(prefix)),
  )) {
    const skillFolder = path.slice(".claude/skills/".length).split("/")[0];
    findings.push({
      rule: "skill-drift",
      path,
      line: 0,
      message: `duplicate .claude/skills copy: canonical skill lives at skills/${skillFolder}/; run \`npx buildproveship-guardrails sync\` to remove it`,
    });
  }
  for (const path of repo.paths.filter((p) =>
    oldSkillPrefixes.some((prefix) => p.startsWith(prefix)),
  )) {
    findings.push({
      rule: "skill-drift",
      path,
      line: 0,
      message: `retired alias renamed to ${skillDir}: run \`npx buildproveship-guardrails sync\` to remove the old copy`,
    });
  }
  for (const path of repo.paths.filter((p) =>
    oldDesignPrefixes.some((prefix) => p.startsWith(prefix)),
  )) {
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
  for (const entry of settingsEntries(
    await packageFile("templates/claude-settings.json"),
    present.has("hooks/no-bypass.js") && present.has("guardrails/skill.js"),
    present.has("package-lock.json"),
  )) {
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
  const copy = ".claude/hooks/no-bypass.js";
  const oldHook = join(root, copy);
  const checkCopy = async () => {
    await assertSafeSyncPath(canonicalRoot, root, copy);
    if (!existsSync(oldHook)) return false;
    verifyCopy(
      await readFile(oldHook, "utf8"),
      await packageFile("hooks/no-bypass.js"),
    );
    return true;
  };
  const migrating = await checkCopy();
  const isSelf =
    canonicalRoot === packageRoot ||
    canonicalRootSkills === canonicalPackageSkills;
  const catalog = await loadCatalog();
  for (const dir of [
    ...catalog.skills.map((entry) => `.claude/skills/${entry.name}`),
    `.claude/skills/${oldSkillName}`,
    `.claude/skills/${oldDesignSkillName}`,
  ]) {
    await removeSafeClaudeSkillDir(canonicalRoot, root, dir);
  }
  const claudeSkillsDir = join(root, ".claude/skills");
  if (existsSync(claudeSkillsDir)) {
    await assertSafeSyncPath(canonicalRoot, root, ".claude/skills");
    if ((await readdir(claudeSkillsDir)).length === 0) {
      await rmdir(claudeSkillsDir);
    }
  }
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
      `skills/${oldDesignSkillName}`,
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
  migrateHook(
    settings,
    settingsEntries(
      await packageFile("templates/claude-settings.json"),
      canonicalRoot === packageRoot,
      existsSync(join(root, "package-lock.json")),
    ),
  );
  await writeSafeSyncFile(
    canonicalRoot,
    root,
    settingsPath,
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  written.push(settingsPath);
  if (migrating && (await checkCopy())) await rm(oldHook);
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
