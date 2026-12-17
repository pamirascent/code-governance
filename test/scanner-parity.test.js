// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Compare the composite action and reusable workflows with the shipped scanner pins.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import {
  externalPins,
  releaseAssets,
  semgrepPin,
  tflintPin,
} from "../dist/src/scanner-pins.js";

/** @param {string} path */
const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");
const steps = parse(read(".github/actions/security-scan/action.yml")).runs
  .steps;
const flags = "--require-hashes --only-binary=:all: --no-deps";

test("[RRDPLAT-651-1] Semgrep installs only the verified lock on both runners", () => {
  const lock = read(semgrepPin.requirements);
  assert.equal(semgrepPin.version, "1.185.0");
  const blocks = lock
    .split(/\n(?=\S)/)
    .filter((block) => block.startsWith("semgrep=="));
  assert.equal(blocks.length, 1);
  assert.ok(blocks[0].startsWith("semgrep==" + semgrepPin.version + " "));
  for (const hash of [
    semgrepPin.wheelSha256,
    "d54c7dc22f6f360e0f9f850b1ecdfe00ec755600f9cf2ec6be3928b42818f1b4",
  ])
    assert.ok(blocks[0].includes("--hash=sha256:" + hash));
  const scan = steps.find(
    (/** @type {{name:string}} */ step) => step.name === "semgrep",
  );
  assert.equal(scan.env.ACTION_PATH, "${{ github.action_path }}");
  assert.ok(
    scan.run.includes(
      'python" -I -m pip install ' +
        flags +
        ' -r "$ACTION_PATH/../../../' +
        semgrepPin.requirements +
        '"',
    ),
  );
  assert.doesNotMatch(scan.run, /semgrep==|\[ -x/);
  const internal = read(
    ".github/workflows/internal-security-scan.yml",
  ).replaceAll(/\\\n +/g, "");
  assert.ok(
    internal.includes(
      "/" +
        semgrepPin.requirements +
        " " +
        createHash("sha256").update(lock).digest("hex"),
    ),
  );
  assert.ok(internal.includes(flags + " -r requirements.txt"));
  const quality = read(".github/workflows/quality-scan.yml").replaceAll(
    /\\\n +/g,
    "",
  );
  assert.ok(
    quality.includes(flags + " -r .quality-tool/" + semgrepPin.requirements),
  );
});

test("[RRDPLAT-651-2] Gitleaks archives and Terraform template match scanner metadata", () => {
  const { env } = steps.find(
    (/** @type {{name:string}} */ step) => step.name === "gitleaks",
  );
  assert.equal(env.GITLEAKS_VERSION, externalPins.gitleaks.version);
  assert.equal(
    env.GITLEAKS_SHA256_LINUX_X64,
    releaseAssets.gitleaks.assetSha256,
  );
  assert.equal(
    env.GITLEAKS_SHA256_DARWIN_ARM64,
    "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
  );
  assert.equal(
    parse(read("templates/devcontainer-terraform.json")).features[
      "ghcr.io/devcontainers/features/terraform:1"
    ].tflint,
    tflintPin.version,
  );
});

// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Detect additional unguarded pip commands in scanner automation.
test("[RRDPLAT-651-3] Every scanner pip install enforces the hash lock", () => {
  for (const path of [
    ".github/actions/security-scan/action.yml",
    ".github/workflows/internal-security-scan.yml",
    ".github/workflows/quality-scan.yml",
  ]) {
    const commands = read(path)
      .replaceAll(/\\\n +/g, "")
      .match(/\bpip(?:3(?:\.\d+)?)?["']?\s+install\b[^;&|\n]*/g);
    assert.ok(commands, path);
    for (const command of commands)
      assert.ok(command.includes(flags + " -r "), path + ": " + command);
  }
});
