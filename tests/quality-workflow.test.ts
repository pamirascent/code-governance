// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: reusable scan workflow security, runtime and IaC selection.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { isIacCandidate } from "../src/trivy-adapter.js";

const workflowDirectory = new URL("../../.github/workflows/", import.meta.url);
await test("reusable workflow: workflow_call, read-only permissions, no secrets, SHA-pinned actions", async () => {
  const text = await readFile(
    new URL("quality-scan.yml", workflowDirectory),
    "utf8",
  );
  assert.match(text, /^on:\n {2}workflow_call:/m);
  assert.match(text, /^permissions:\n {2}contents: read\n/m);
  assert.equal(text.includes("secrets."), false);
  assert.equal(/^\s+secrets:/m.test(text), false);
  assert.equal(/\bwrite\b/.test(text.replace(/--write/g, "")), false);
  for (const input of [
    "enforce",
    "node-version",
    "scanners",
    "code-governance-ref",
    "osv-mode",
  ])
    assert.match(text, new RegExp(`^ {6}${input}:`, "m"));
  assert.match(text, /enforce:[\s\S]*?default: false/);
  assert.match(text, /node-version:[\s\S]*?default: 24\.24\.0/);
  assert.match(text, /osv-mode:[\s\S]*?default: online/);
  assert.match(
    text,
    /name: code-quality-results\n\s+path: .*\n\s+retention-days: 90/,
  );
  assert.equal(/name: quality-scan\b/.test(text), false);
  const uses = [...text.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(uses.length >= 3);
  for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, u);
  // Inputs reach shell steps only through env, never interpolated into scripts.
  assert.equal(/run:[^\n]*\$\{\{\s*inputs\./.test(text), false);
});

await test("reusable workflow provisions a sha256-verified Git >= 2.47 before the scans run", async () => {
  const text = await readFile(
    new URL("quality-scan.yml", workflowDirectory),
    "utf8",
  );
  const provision = text.indexOf("name: Provision pinned Git");
  const scans = text.indexOf("name: Run scans");
  assert.ok(provision > 0 && provision < scans, "Git is provisioned first");
  const step = text.slice(provision, scans);
  const version = /GIT_VERSION: ['"](\d+)\.(\d+)\.(\d+)['"]/.exec(step);
  assert.ok(version, "version is pinned");
  const [major, minor] = [Number(version[1]), Number(version[2])];
  assert.ok(major > 2 || (major === 2 && minor >= 47), "Git >= 2.47");
  assert.match(step, /GIT_SHA256: [0-9a-f]{64}\n/);
  assert.match(step, /sha256sum -c -/);
  assert.match(step, /https:\/\/www\.kernel\.org\/pub\/software\/scm\/git\//);
  assert.match(
    step,
    /echo "CODE_QUALITY_GIT_EXECUTABLE=\$prefix\/bin\/git" >> "\$GITHUB_ENV"/,
  );
});

await test("trivy candidate selection keeps IaC and drops lockfiles, manifests and vendored data", () => {
  for (const keep of [
    "main.tf",
    "infra/vars.tfvars",
    "k8s/deploy.yaml",
    "cfn/template.json",
    "Dockerfile",
    "docker/Dockerfile.prod",
    "compose.yml",
  ])
    assert.equal(isIacCandidate(keep), true, keep);
  for (const drop of [
    "package.json",
    "web/package-lock.json",
    "pnpm-lock.yaml",
    "tsconfig.build.json",
    "apps/a/jsconfig.json",
    ".eslintrc.json",
    "dist/bundle.json",
    "node_modules/x/k8s.yaml",
    "trivy.yaml",
    "README.md",
    "src/App.tsx",
  ])
    assert.equal(isIacCandidate(drop), false, drop);
});
