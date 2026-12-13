// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: validates canonical skills/, skills/catalog.json, progressive-disclosure budgets, markdown links, Gemini model hygiene, 8 specialized agent contracts, and opt-in sync/self-sync behavior; does not call external LLMs.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import { parse as parseYaml } from "yaml";
import { findAll } from "../guardrails/index.js";
import { resolveSkillNames, syncSkill } from "../guardrails/skill.js";
import { repo } from "./guardrails-repo.js";

const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const skillsRoot = join(rootDir, "skills");

const REQUIRED_AGENT_SECTIONS = [
  "## Mission & Scope",
  "## Model Tier & Cost Budget",
  "## Tool Allowlist (Least Privilege)",
  "## Structured Input/Output Contract",
  "## Deterministic Verification & Eval Gate",
  "## Human Approval & Escalation Boundary",
  "## Circuit Breakers & Security Guardrails",
];

// Built from fragments so this test file does not match its own negative checks.
const DEPRECATED_GEMINI_MARKERS = [
  ["gemini-", "2.5"].join(""),
  ["gemini-", "2.0"].join(""),
  ["gemini-", "1.5"].join(""),
  ["gemini-4-", "argon"].join(""),
  ["google-", "generativeai"].join(""),
  ["@google/", "generative-ai"].join(""),
];

/** @param {string} dir @returns {string[]} */
function markdownFilesUnder(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...markdownFilesUnder(full));
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out.sort();
}

test("top-level skill/ duplicate is removed and package.json publishes skills/", () => {
  assert.equal(
    existsSync(join(rootDir, "skill")),
    false,
    "duplicate skill/ directory must stay deleted",
  );
  const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8"));
  assert.ok(
    pkg.files.includes("skills"),
    "package.json files must include skills",
  );
  assert.equal(
    pkg.files.includes("skill"),
    false,
    "package.json files must not include duplicate skill/",
  );
});

test("skills/catalog.json passes strict schema validation and matches skills/ directories 1:1", () => {
  const catalog = JSON.parse(
    readFileSync(join(skillsRoot, "catalog.json"), "utf8"),
  );
  const ajv = new Ajv({ strict: true, allErrors: true });
  const validate = ajv.compile({
    type: "object",
    additionalProperties: false,
    required: ["version", "canonicalPackage", "skills"],
    properties: {
      version: { type: "integer", const: 1 },
      canonicalPackage: {
        type: "string",
        const: "@pamirascent/code-governance",
      },
      skills: {
        type: "array",
        minItems: 13,
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "name",
            "pack",
            "path",
            "targetRepos",
            "defaultModelTier",
            "thinkingLevel",
            "approvalBoundary",
            "summary",
          ],
          properties: {
            name: { type: "string", pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
            pack: { enum: ["core", "design", "lessons", "agents"] },
            path: { type: "string", pattern: "^skills/[a-z0-9-]+/SKILL\\.md$" },
            targetRepos: {
              type: "array",
              minItems: 1,
              items: { type: "string", minLength: 1 },
            },
            defaultModelTier: {
              enum: [
                "gemini-decision-1",
                "gemini-3.1-flash-lite",
                "gemini-3.5-flash-lite",
                "gemini-4-hydrogen",
                "gemini-4-neon",
                "gemini-4-carbon",
              ],
            },
            thinkingLevel: { enum: ["minimal", "low", "medium", "high"] },
            approvalBoundary: { type: "string", minLength: 5 },
            summary: { type: "string", minLength: 20 },
          },
        },
      },
    },
  });
  assert.equal(validate(catalog), true, ajv.errorsText(validate.errors));

  const catalogNames = catalog.skills
    .map((/** @type {{ name: string }} */ s) => s.name)
    .sort();
  const dirNames = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(catalogNames, dirNames);
  for (const entry of catalog.skills) {
    assert.equal(entry.path, `skills/${entry.name}/SKILL.md`);
    assert.equal(existsSync(join(rootDir, entry.path)), true);
  }
});

test("every SKILL.md meets frontmatter, size budget, link integrity, and current-Gemini-SDK standards", () => {
  const dirs = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const dirName of dirs) {
    const skillPath = join(skillsRoot, dirName, "SKILL.md");
    const text = readFileSync(skillPath, "utf8");
    const bytes = statSync(skillPath).size;
    const lines = text.split("\n").length;

    assert.ok(
      bytes <= 16_384,
      `${dirName}/SKILL.md is ${String(bytes)} bytes (limit 16,384)`,
    );
    assert.ok(
      lines <= 220,
      `${dirName}/SKILL.md is ${String(lines)} lines (limit 220)`,
    );

    const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    assert.ok(fmMatch?.[1], `${dirName}/SKILL.md missing YAML frontmatter`);
    const fm = parseYaml(fmMatch[1]);
    assert.equal(typeof fm, "object");
    assert.equal(
      fm.name,
      dirName,
      `${dirName}/SKILL.md frontmatter name mismatch`,
    );
    assert.equal(typeof fm.description, "string");
    const desc = fm.description.trim();
    assert.ok(
      desc.length >= 40 && desc.length <= 700,
      `${dirName}/SKILL.md description length ${String(desc.length)} must be 40..700`,
    );
  }

  for (const mdPath of markdownFilesUnder(skillsRoot)) {
    const text = readFileSync(mdPath, "utf8");
    for (const marker of DEPRECATED_GEMINI_MARKERS) {
      assert.equal(
        text.includes(marker),
        false,
        `${mdPath} references deprecated Gemini model/SDK marker ${marker}`,
      );
    }
    const stripped = text.replace(/```[\s\S]*?```/g, "");
    for (const match of stripped.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const target = match[1] ?? "";
      if (
        !target ||
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("#")
      ) {
        continue;
      }
      const cleanTarget = target.split("#")[0] ?? "";
      const resolved = resolve(dirname(mdPath), cleanTarget);
      assert.equal(
        existsSync(resolved),
        true,
        `${mdPath} has broken relative link: ${target}`,
      );
    }
  }
});

test("all 8 specialized agent skills enforce the 7 contract sections and shared standards links", () => {
  const agentDirs = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("agent-"))
    .map((entry) => entry.name)
    .sort();
  assert.equal(agentDirs.length, 8, "expected 8 specialized agent-* skills");

  for (const dirName of agentDirs) {
    const text = readFileSync(join(skillsRoot, dirName, "SKILL.md"), "utf8");
    for (const heading of REQUIRED_AGENT_SECTIONS) {
      assert.ok(
        text.includes(heading),
        `${dirName}/SKILL.md missing section "${heading}"`,
      );
    }
    assert.ok(
      text.includes(
        "../buildproveship-agent-standards/references/ai-cost-and-model-routing.md",
      ),
      `${dirName}/SKILL.md must link ai-cost-and-model-routing.md`,
    );
    assert.ok(
      text.includes(
        "../buildproveship-agent-standards/references/agent-security-and-evals.md",
      ),
      `${dirName}/SKILL.md must link agent-security-and-evals.md`,
    );
  }
});

test("resolveSkillNames and syncSkill support opt-in packs, clean retired design aliases, and preserve self skills/", async (t) => {
  const agentNames = await resolveSkillNames({ pack: "agents" });
  assert.ok(agentNames.includes("buildproveship-code-quality"));
  assert.ok(agentNames.includes("buildproveship-rules"));
  assert.ok(agentNames.includes("agent-orchestrator-router"));
  assert.ok(agentNames.includes("agent-cloud-uat-watchdog"));

  await assert.rejects(
    () => resolveSkillNames({ include: ["non-existent-skill"] }),
    /unknown skill/,
  );

  const root = await repo({
    "skills/releaseready-design-guardrails/SKILL.md": "old\n",
    ".claude/skills/releaseready-design-guardrails/SKILL.md": "old stub\n",
  });
  assert.equal(
    existsSync(join(root, "skills/releaseready-design-guardrails/SKILL.md")),
    false,
  );
  assert.equal(
    existsSync(
      join(root, ".claude/skills/releaseready-design-guardrails/SKILL.md"),
    ),
    false,
  );

  writeFileSync(
    join(root, "buildproveship-guardrails.json"),
    JSON.stringify({ skills: { include: ["agent-tdm-steward"] } }),
  );
  await syncSkill(root);
  assert.equal(
    existsSync(join(root, "skills/agent-tdm-steward/SKILL.md")),
    true,
  );
  assert.equal(
    existsSync(join(root, ".claude/skills/agent-tdm-steward/SKILL.md")),
    true,
  );

  mkdirSync(join(root, "skills/releaseready-design-guardrails"), {
    recursive: true,
  });
  writeFileSync(
    join(root, "skills/releaseready-design-guardrails/SKILL.md"),
    "stale\n",
  );
  const warnings = (await findAll(root)).filter(
    (f) =>
      f.rule === "skill-drift" &&
      f.severity === "warning" &&
      f.path === "skills/releaseready-design-guardrails/SKILL.md",
  );
  assert.equal(warnings.length, 1);

  // Self-sync on code-governance (directly or via symlink) must never delete canonical skills/.
  const selfWritten = await syncSkill(rootDir);
  assert.equal(
    selfWritten.some((p) => p.startsWith("skills/")),
    false,
  );
  const linkBase = mkdtempSync(join(tmpdir(), "skills-self-link-"));
  t.after(() => rmSync(linkBase, { recursive: true, force: true }));
  const linkRoot = join(linkBase, "code-governance-link");
  symlinkSync(rootDir, linkRoot);
  const linkWritten = await syncSkill(linkRoot);
  assert.equal(
    linkWritten.some((p) => p.startsWith("skills/")),
    false,
  );
  assert.equal(existsSync(join(skillsRoot, "catalog.json")), true);
});

test("Antigravity .agents/skills.json discovers all catalog skills under skills/", () => {
  const manifestPath = join(rootDir, ".agents/skills.json");
  assert.equal(existsSync(manifestPath), true);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.ok(Array.isArray(manifest.entries) && manifest.entries.length > 0);
  const discovered = new Set();
  for (const entry of manifest.entries) {
    assert.equal(typeof entry.path, "string");
    const entryDir = join(rootDir, entry.path);
    assert.equal(
      existsSync(entryDir),
      true,
      `missing entry path: ${entry.path}`,
    );
    for (const child of readdirSync(entryDir, { withFileTypes: true })) {
      if (
        child.isDirectory() &&
        existsSync(join(entryDir, child.name, "SKILL.md"))
      ) {
        discovered.add(child.name);
      }
    }
  }
  const catalog = JSON.parse(
    readFileSync(join(skillsRoot, "catalog.json"), "utf8"),
  );
  for (const entry of catalog.skills) {
    assert.equal(
      discovered.has(entry.name),
      true,
      `.agents/skills.json must discover catalog skill "${entry.name}"`,
    );
  }
});

test("syncSkill refuses symlinked skills/ or .claude/skills/ roots without deleting external targets", async (t) => {
  const externalDir = mkdtempSync(join(tmpdir(), "skills-external-target-"));
  t.after(() => rmSync(externalDir, { recursive: true, force: true }));
  const sentinelDir = join(externalDir, "buildproveship-code-quality");
  mkdirSync(sentinelDir, { recursive: true });
  const sentinelFile = join(sentinelDir, "SENTINEL.md");
  writeFileSync(sentinelFile, "do not delete\n");

  const repoWithLinkedSkills = mkdtempSync(
    join(tmpdir(), "skills-linked-repo-"),
  );
  t.after(() => rmSync(repoWithLinkedSkills, { recursive: true, force: true }));
  symlinkSync(externalDir, join(repoWithLinkedSkills, "skills"));

  await assert.rejects(
    () => syncSkill(repoWithLinkedSkills),
    /refusing to sync across symlinked path "skills"/,
  );
  assert.equal(
    existsSync(sentinelFile),
    true,
    "external target inside symlinked skills/ must remain untouched",
  );

  const repoWithDanglingSkills = mkdtempSync(
    join(tmpdir(), "skills-dangling-repo-"),
  );
  t.after(() =>
    rmSync(repoWithDanglingSkills, { recursive: true, force: true }),
  );
  symlinkSync(
    join(externalDir, "does-not-exist"),
    join(repoWithDanglingSkills, "skills"),
  );
  await assert.rejects(
    () => syncSkill(repoWithDanglingSkills),
    /refusing to sync across unresolved symlink "skills"/,
  );

  const repoWithLinkedClaude = mkdtempSync(
    join(tmpdir(), "skills-linked-claude-"),
  );
  t.after(() => rmSync(repoWithLinkedClaude, { recursive: true, force: true }));
  mkdirSync(join(repoWithLinkedClaude, ".claude"), { recursive: true });
  symlinkSync(externalDir, join(repoWithLinkedClaude, ".claude/skills"));
  await assert.rejects(
    () => syncSkill(repoWithLinkedClaude),
    /refusing to sync across symlinked path "\.claude\/skills"/,
  );
  assert.equal(existsSync(sentinelFile), true);

  // Nested symlinks below top-level directories must also be rejected untouched.
  const externalFile = join(externalDir, "external-target.txt");
  writeFileSync(externalFile, "untouched external content\n");

  const repoNestedClaudeDir = mkdtempSync(
    join(tmpdir(), "skills-nested-claude-dir-"),
  );
  t.after(() => rmSync(repoNestedClaudeDir, { recursive: true, force: true }));
  mkdirSync(join(repoNestedClaudeDir, ".claude/skills"), { recursive: true });
  symlinkSync(
    sentinelDir,
    join(repoNestedClaudeDir, ".claude/skills/buildproveship-code-quality"),
  );
  await assert.rejects(
    () => syncSkill(repoNestedClaudeDir),
    /refusing to sync across symlinked path "\.claude\/skills\/buildproveship-code-quality"/,
  );
  assert.equal(readFileSync(sentinelFile, "utf8"), "do not delete\n");

  const repoNestedClaudeLeaf = mkdtempSync(
    join(tmpdir(), "skills-nested-claude-leaf-"),
  );
  t.after(() => rmSync(repoNestedClaudeLeaf, { recursive: true, force: true }));
  mkdirSync(
    join(repoNestedClaudeLeaf, ".claude/skills/buildproveship-code-quality"),
    { recursive: true },
  );
  symlinkSync(
    externalFile,
    join(
      repoNestedClaudeLeaf,
      ".claude/skills/buildproveship-code-quality/SKILL.md",
    ),
  );
  await assert.rejects(
    () => syncSkill(repoNestedClaudeLeaf),
    /refusing to sync across symlinked path "\.claude\/skills\/buildproveship-code-quality\/SKILL\.md"/,
  );
  assert.equal(
    readFileSync(externalFile, "utf8"),
    "untouched external content\n",
  );

  const repoLinkedSettings = mkdtempSync(
    join(tmpdir(), "skills-linked-settings-"),
  );
  t.after(() => rmSync(repoLinkedSettings, { recursive: true, force: true }));
  mkdirSync(join(repoLinkedSettings, ".claude"), { recursive: true });
  symlinkSync(externalFile, join(repoLinkedSettings, ".claude/settings.json"));
  await assert.rejects(
    () => syncSkill(repoLinkedSettings),
    /refusing to sync across symlinked path "\.claude\/settings\.json"/,
  );
  assert.equal(
    readFileSync(externalFile, "utf8"),
    "untouched external content\n",
  );

  const repoLinkedAgentsMd = mkdtempSync(
    join(tmpdir(), "skills-linked-agentsmd-"),
  );
  t.after(() => rmSync(repoLinkedAgentsMd, { recursive: true, force: true }));
  symlinkSync(externalFile, join(repoLinkedAgentsMd, "AGENTS.md"));
  await assert.rejects(
    () => syncSkill(repoLinkedAgentsMd),
    /refusing to sync across symlinked path "AGENTS\.md"/,
  );
  assert.equal(
    readFileSync(externalFile, "utf8"),
    "untouched external content\n",
  );
});

test("retired releaseready-code-quality alias does not exist in code-governance and any file under it triggers skill-drift (RRDPLAT-287)", async () => {
  const retired = "release" + "ready-code-quality";
  assert.equal(existsSync(join(rootDir, "skills", retired)), false);
  assert.equal(existsSync(join(rootDir, ".claude/skills", retired)), false);

  const root = await repo({
    [`skills/${retired}/references/extra.md`]: "extra\n",
    [`.claude/skills/${retired}/references/stub.md`]: "stub\n",
  });
  // repo() runs syncSkill(), which cleans any retired alias paths immediately.
  assert.equal(existsSync(join(root, "skills", retired)), false);
  assert.equal(existsSync(join(root, ".claude/skills", retired)), false);

  mkdirSync(join(root, `.claude/skills/${retired}/references`), {
    recursive: true,
  });
  writeFileSync(
    join(root, `.claude/skills/${retired}/references/extra.md`),
    "reintroduced\n",
  );
  const drift = (await findAll(root))
    .filter((f) => f.rule === "skill-drift")
    .map((f) => f.path);
  assert.deepEqual(drift, [`.claude/skills/${retired}/references/extra.md`]);
});
