// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: skill-drift on a throwaway git repo for canonical skills/ and duplicate .claude/skills/ detection and cleanup; not the code-quality skill copy checks in guardrails.test.js.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { syncSkill } from "../guardrails/skill.js";
import { repo } from "./guardrails-repo.js";

test("skill-drift: the rules skill is synced too, and AGENTS.md must point to it", async () => {
  const root = await repo({
    "AGENTS.md": "Read skills/buildproveship-code-quality/SKILL.md.\n",
  });
  writeFileSync(
    join(root, "skills/buildproveship-rules/references/design.md"),
    "edited",
  );
  const drift = (await findAll(root)).filter((f) => f.rule === "skill-drift");
  assert.deepEqual(drift.map((f) => f.path).sort(), [
    "AGENTS.md",
    "skills/buildproveship-rules/references/design.md",
  ]);
  assert.match(
    drift.find((f) => f.path === "AGENTS.md")?.message ?? "",
    /skills\/buildproveship-rules\/SKILL\.md/,
  );
});

test("skill-drift: duplicate .claude/skills copies of canonical skills fail and sync removes them while preserving custom skills", async () => {
  const root = await repo({
    ".claude/skills/buildproveship-code-quality/SKILL.md": "stub\n",
    ".claude/skills/buildproveship-rules/SKILL.md": "stub\n",
    ".claude/skills/custom-local/SKILL.md": "custom\n",
  });
  assert.equal(
    existsSync(join(root, ".claude/skills/buildproveship-code-quality")),
    false,
  );
  assert.equal(
    existsSync(join(root, ".claude/skills/buildproveship-rules")),
    false,
  );
  assert.equal(
    existsSync(join(root, ".claude/skills/custom-local/SKILL.md")),
    true,
  );

  mkdirSync(join(root, ".claude/skills/buildproveship-rules"), {
    recursive: true,
  });
  writeFileSync(
    join(root, ".claude/skills/buildproveship-rules/SKILL.md"),
    "duplicate\n",
  );
  const drift = (await findAll(root)).filter((f) => f.rule === "skill-drift");
  assert.deepEqual(
    drift.map((f) => f.path),
    [".claude/skills/buildproveship-rules/SKILL.md"],
  );
  await syncSkill(root);
  assert.equal(
    existsSync(join(root, ".claude/skills/buildproveship-rules")),
    false,
  );
  assert.equal(
    existsSync(join(root, ".claude/skills/custom-local/SKILL.md")),
    true,
  );
});
