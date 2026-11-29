// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: checks the environment the guardrails give knip and that runKnip passes it to the knip process; it does not run knip or a 4 GB box.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { knipEnv } from "../guardrails/index.js";

test("knip runs with its raw-transfer buffer off and keeps the rest of the environment", () => {
  const env = knipEnv({ PATH: "/bin", KNIP_DISABLE_RAW_TRANSFER: "0" });
  assert.equal(env.KNIP_DISABLE_RAW_TRANSFER, "1");
  assert.equal(env.PATH, "/bin");
});

test("runKnip hands that environment to the knip process, so a 4 GB runner can parse files (RRDPLAT-164)", () => {
  const source = readFileSync(
    new URL("../guardrails/index.js", import.meta.url),
    "utf8",
  );
  const runKnip = source.slice(
    source.indexOf("function runKnip"),
    source.indexOf("function runJscpd"),
  );
  assert.match(runKnip, /knipEnv\(\)/);
  assert.match(source, /stdio: "inherit",\n\s+env,/);
});

test("the shared ci job sets the same switch for repos still on an older guardrails version", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/reusable-ci.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /^ {4}env:\n {6}KNIP_DISABLE_RAW_TRANSFER: "1"$/m);
});
