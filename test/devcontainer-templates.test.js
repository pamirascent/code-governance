// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: validates Dev Container templates, .devcontainer/devcontainer.json, package exports, and zero Mac-only paths in active agent/dev docs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const MAC_VOLUME_MARKER = ["/Volumes/", "A010"].join("");
const HOMEBREW_MARKER = ["/opt/", "homebrew"].join("");

/** @param {string} relativePath */
function readJson(relativePath) {
  return JSON.parse(
    readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8"),
  );
}

test("Dev Container templates and repo devcontainer.json are valid and portable", () => {
  const nodeTpl = readJson("templates/devcontainer-node.json");
  assert.equal(
    nodeTpl.image,
    "mcr.microsoft.com/devcontainers/base:ubuntu-24.04",
  );
  assert.equal(
    nodeTpl.features?.["ghcr.io/devcontainers/features/node:1"]?.version,
    "24.24.0",
  );
  assert.ok(
    nodeTpl.features?.["ghcr.io/devcontainers/features/github-cli:1"],
    "node template must include github-cli feature",
  );
  assert.match(nodeTpl.postCreateCommand ?? "", /gitleaks/);
  assert.match(nodeTpl.postCreateCommand ?? "", /sha256sum -c/);
  assert.match(nodeTpl.postCreateCommand ?? "", /corepack enable/);
  assert.match(nodeTpl.postCreateCommand ?? "", /NODE_AUTH_TOKEN/);
  assert.equal(
    nodeTpl.containerEnv?.NODE_AUTH_TOKEN,
    "${localEnv:NODE_AUTH_TOKEN}",
  );
  assert.equal(nodeTpl.remoteEnv?.TMPDIR, "/tmp");

  const tfTpl = readJson("templates/devcontainer-terraform.json");
  assert.equal(
    tfTpl.image,
    "mcr.microsoft.com/devcontainers/base:ubuntu-24.04",
  );
  assert.equal(
    tfTpl.features?.["ghcr.io/devcontainers/features/terraform:1"]?.version,
    "1.13.5",
  );
  assert.equal(
    tfTpl.features?.["ghcr.io/devcontainers/features/terraform:1"]?.tflint,
    "0.65.0",
  );
  assert.equal(
    tfTpl.features?.["ghcr.io/devcontainers/features/python:1"]?.version,
    "3.12",
  );
  assert.match(tfTpl.postCreateCommand ?? "", /make platform-tools/);
  assert.match(tfTpl.postCreateCommand ?? "", /checkov==3\.4\.3/);
  assert.equal(tfTpl.remoteEnv?.TMPDIR, "/tmp");

  const repoDc = readJson(".devcontainer/devcontainer.json");
  assert.equal(
    repoDc.image,
    "mcr.microsoft.com/devcontainers/base:ubuntu-24.04",
  );
  assert.equal(
    repoDc.features?.["ghcr.io/devcontainers/features/node:1"]?.version,
    "24.24.0",
  );
  assert.match(repoDc.postCreateCommand ?? "", /gitleaks/);
  assert.match(
    repoDc.postCreateCommand ?? "",
    /pnpm install --frozen-lockfile --ignore-scripts/,
  );
  assert.match(repoDc.postCreateCommand ?? "", /NODE_AUTH_TOKEN/);
  assert.equal(
    repoDc.containerEnv?.NODE_AUTH_TOKEN,
    "${localEnv:NODE_AUTH_TOKEN}",
  );
  assert.equal(repoDc.remoteEnv?.TMPDIR, "/tmp");

  for (const name of [
    "devcontainer-node.json",
    "devcontainer-terraform.json",
  ]) {
    assert.ok(
      require.resolve(`@pamirascent/code-governance/templates/${name}`),
      `package export missing for templates/${name}`,
    );
  }
});

test("cloud-agent docs, templates, and active guides have zero hardcoded Mac paths", () => {
  const cloudDoc = readFileSync(
    new URL("../docs/cloud-agent-environments.md", import.meta.url),
    "utf8",
  );
  assert.match(cloudDoc, /copilot-setup-steps\.yml/);
  assert.match(cloudDoc, /ENABLE_NPMJS_PUBLISH/);
  assert.match(cloudDoc, /backfill_npmjs_tag/);
  assert.match(cloudDoc, /devcontainer-node\.json/);
  assert.match(cloudDoc, /devcontainer-terraform\.json/);

  for (const rel of [
    "CLAUDE.md",
    "AGENTS.md",
    "templates/AGENTS.md",
    "docs/working-without-claude.md",
    "docs/cloud-agent-environments.md",
    "skills/buildproveship-rules/references/owner-rules.md",
    ".devcontainer/devcontainer.json",
    "templates/devcontainer-node.json",
    "templates/devcontainer-terraform.json",
  ]) {
    const content = readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
    assert.equal(
      content.includes(MAC_VOLUME_MARKER),
      false,
      `${rel} must not contain hardcoded Mac volume path`,
    );
    assert.equal(
      content.includes(HOMEBREW_MARKER),
      false,
      `${rel} must not contain hardcoded Homebrew path`,
    );
  }
});
