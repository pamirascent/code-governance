// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: skill-drift on a throwaway git repo for the buildproveship-rules skill (synced copy and AGENTS.md pointer); not the code-quality skill, which guardrails.test.js covers.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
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
