// Classification: integration; synthetic git repositories and fake gh CLI; Not Reviewed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  hasPassedHostedCheck,
  verifyMergeProof,
} from "../hooks/hosted-check.js";

const sandboxDir = mkdtempSync(join(tmpdir(), "hosted-check-test-"));
after(() => rmSync(sandboxDir, { recursive: true, force: true }));

/** @param {string} cwd @param {string[]} args */
function runGit(cwd, ...args) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const res = spawnSync("git", args, { cwd, encoding: "utf8", env });
  assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout.trim();
}

/** @param {string} cwd @param {string} rel @param {string} body */
function putFile(cwd, rel, body) {
  mkdirSync(join(cwd, rel, ".."), { recursive: true });
  writeFileSync(join(cwd, rel), body);
}

/** @param {Record<string, string>} mainFiles */
function initHostedRepo(mainFiles) {
  const root = mkdtempSync(join(sandboxDir, "repo-"));
  const remote = join(root, "remote.git");
  const work = join(root, "work");
  runGit(root, "init", "--bare", "--initial-branch=main", remote);
  runGit(root, "clone", "--quiet", remote, work);
  runGit(work, "config", "user.email", "ci@example.invalid");
  runGit(work, "config", "user.name", "CI Fixture");
  runGit(work, "config", "commit.gpgsign", "false");
  for (const [file, content] of Object.entries(mainFiles))
    putFile(work, file, content);
  runGit(work, "add", ".");
  runGit(work, "commit", "--quiet", "-m", "RRDPLAT-114: main baseline");
  runGit(work, "push", "--quiet", "origin", "main");
  return work;
}

/** @param {string} work @param {string} branch @param {Record<string, string>} files */
function checkoutBranch(work, branch, files) {
  runGit(work, "checkout", "--quiet", "-B", branch, "origin/main");
  for (const [file, content] of Object.entries(files))
    putFile(work, file, content);
  runGit(work, "add", ".");
  runGit(work, "commit", "--quiet", "-m", "RRDPLAT-114: branch edit");
}

/**
 * @template T
 * @param {string} work
 * @param {(apiPath: string) => { status: number, body?: unknown }} handler
 * @param {() => T} fn
 * @returns {T}
 */
function withFakeGh(work, handler, fn) {
  const binDir = mkdtempSync(join(work, ".git", "gh-bin-"));
  const scriptPath = join(binDir, "gh-responder.cjs");
  const ghPath = join(binDir, "gh");
  writeFileSync(
    scriptPath,
    [
      "const path = process.argv[process.argv.length - 1];",
      "const map = JSON.parse(process.env.FAKE_GH_RESPONSES || '{}');",
      "const entry = map[path] || { status: 1, body: '' };",
      "if (entry.body !== undefined) process.stdout.write(typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body));",
      "process.exit(entry.status);",
    ].join("\n"),
  );
  writeFileSync(
    ghPath,
    `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`,
  );
  chmodSync(ghPath, 0o700);
  const prevPath = process.env["PATH"];
  const prevResponses = process.env["FAKE_GH_RESPONSES"];
  /** @type {Record<string, { status: number, body?: unknown }>} */
  const responses = {};
  for (const suffix of [
    "rules/branches/main",
    "branches/main/protection/required_status_checks",
    ...(process.env["FAKE_GH_EXTRA_SUFFIXES"]
      ? process.env["FAKE_GH_EXTRA_SUFFIXES"].split(",")
      : []),
  ]) {
    for (const repo of ["buildproveship/buildproveship", "example/consumer"]) {
      const apiPath = `repos/${repo}/${suffix}`;
      responses[apiPath] = handler(apiPath);
    }
  }
  process.env["PATH"] = `${binDir}:${prevPath ?? ""}`;
  process.env["FAKE_GH_RESPONSES"] = JSON.stringify(responses);
  try {
    return fn();
  } finally {
    process.env["PATH"] = prevPath;
    if (prevResponses === undefined) delete process.env["FAKE_GH_RESPONSES"];
    else process.env["FAKE_GH_RESPONSES"] = prevResponses;
  }
}

/** @param {string} sourceType @param {string} source @param {string} [context] @param {number} [integrationId] */
function ruleset(
  sourceType,
  source,
  context = "ci / ci",
  integrationId = 15368,
) {
  return [
    {
      type: "required_status_checks",
      ruleset_source_type: sourceType,
      ruleset_source: source,
      parameters: {
        required_status_checks: [{ context, integration_id: integrationId }],
      },
    },
  ];
}

test("verifyMergeProof accepts green Cloud CI (ci / ci) on hosted-merge-gate repos without ~/.cache/bps-prepush-passed", () => {
  const pkg = {
    name: "buildproveship",
    scripts: { check: "exit 1" },
    "buildproveship-hooks": {
      "hosted-status-check": "ci / ci",
      "push-policy": "hosted-merge-gate",
    },
  };
  const work = initHostedRepo({ "package.json": JSON.stringify(pkg) });
  checkoutBranch(work, "feature/RRDPLAT-530-merge-proof", {
    "src/a.js": "export const a = 1;\n",
  });
  const headSha = runGit(work, "rev-parse", "HEAD");
  const missingRecord = join(sandboxDir, "does-not-exist-prepush-passed");
  const prevRecord = process.env["BPS_PREPUSH_PASSED_FILE"];
  const prevExtra = process.env["FAKE_GH_EXTRA_SUFFIXES"];
  process.env["BPS_PREPUSH_PASSED_FILE"] = missingRecord;
  process.env["FAKE_GH_EXTRA_SUFFIXES"] = `commits/${headSha}/check-runs`;

  try {
    // Green GitHub Actions ci / ci check run passes even with no ~/.cache/bps-prepush-passed file.
    withFakeGh(
      work,
      (apiPath) => {
        if (
          apiPath === "repos/buildproveship/buildproveship/rules/branches/main"
        )
          return {
            status: 0,
            body: ruleset("Repository", "buildproveship/buildproveship"),
          };
        if (
          apiPath ===
          `repos/buildproveship/buildproveship/commits/${headSha}/check-runs`
        )
          return {
            status: 0,
            body: {
              check_runs: [
                {
                  name: "ci / ci",
                  status: "completed",
                  conclusion: "success",
                  app: { id: 15368 },
                },
              ],
            },
          };
        return { status: 1 };
      },
      () => {
        assert.equal(
          hasPassedHostedCheck(
            work,
            "buildproveship/buildproveship",
            headSha,
            "ci / ci",
          ),
          true,
        );
        assert.deepEqual(
          verifyMergeProof(work, headSha, {
            url: "https://github.com/buildproveship/buildproveship.git",
          }),
          {
            ok: true,
            mode: "hosted",
            context: "ci / ci",
            sha: headSha,
          },
        );
      },
    );

    // Fails closed when check-run is failed, pending, or from a non-Actions app.
    for (const checkRun of [
      {
        name: "ci / ci",
        status: "completed",
        conclusion: "failure",
        app: { id: 15368 },
      },
      {
        name: "ci / ci",
        status: "in_progress",
        conclusion: null,
        app: { id: 15368 },
      },
      {
        name: "ci / ci",
        status: "completed",
        conclusion: "success",
        app: { id: 99999 },
      },
    ]) {
      withFakeGh(
        work,
        (apiPath) => {
          if (
            apiPath ===
            "repos/buildproveship/buildproveship/rules/branches/main"
          )
            return {
              status: 0,
              body: ruleset("Repository", "buildproveship/buildproveship"),
            };
          if (
            apiPath ===
            `repos/buildproveship/buildproveship/commits/${headSha}/check-runs`
          )
            return { status: 0, body: { check_runs: [checkRun] } };
          return { status: 1 };
        },
        () => {
          const res = verifyMergeProof(work, headSha, {
            url: "https://github.com/buildproveship/buildproveship.git",
          });
          assert.equal(res.ok, false);
        },
      );
    }

    // Configuring hosted-status-check without explicit push-policy: "hosted-merge-gate"
    // must NOT activate hosted merge proof.
    const statusWithoutPolicy = initHostedRepo({
      "package.json": JSON.stringify({
        name: "status-only",
        scripts: { check: "exit 0" },
        "buildproveship-hooks": { "hosted-status-check": "ci / ci" },
      }),
    });
    const statusOnlySha = runGit(statusWithoutPolicy, "rev-parse", "HEAD");
    process.env["FAKE_GH_EXTRA_SUFFIXES"] =
      `commits/${statusOnlySha}/check-runs`;
    withFakeGh(
      statusWithoutPolicy,
      (apiPath) => {
        if (apiPath === "repos/example/consumer/rules/branches/main")
          return { status: 0, body: ruleset("Repository", "example/consumer") };
        if (
          apiPath ===
          `repos/example/consumer/commits/${statusOnlySha}/check-runs`
        )
          return {
            status: 0,
            body: {
              check_runs: [
                {
                  name: "ci / ci",
                  status: "completed",
                  conclusion: "success",
                  app: { id: 15368 },
                },
              ],
            },
          };
        return { status: 1 };
      },
      () => {
        const res = verifyMergeProof(statusWithoutPolicy, statusOnlySha, {
          url: "https://github.com/example/consumer.git",
        });
        assert.equal(res.ok, false);
        assert.equal(res.mode, "local");
      },
    );

    // Local-only repos still require BPS_PREPUSH_PASSED_FILE to list the SHA.
    const localOnly = initHostedRepo({
      "package.json": JSON.stringify({
        name: "local-only",
        scripts: { check: "exit 0" },
      }),
    });
    const localSha = runGit(localOnly, "rev-parse", "HEAD");
    assert.equal(verifyMergeProof(localOnly, localSha).ok, false);
    writeFileSync(missingRecord, `${localSha}\n`);
    assert.deepEqual(verifyMergeProof(localOnly, localSha), {
      ok: true,
      mode: "local",
      sha: localSha,
    });

    // Bootstrapping hosted-merge-gate on a PR branch works when main branch protection enforces ci / ci,
    // and fails closed when main does not enforce it.
    checkoutBranch(localOnly, "feature/RRDPLAT-533-bootstrap-hosted", {
      "package.json": JSON.stringify({
        name: "local-only",
        scripts: { check: "exit 0" },
        "buildproveship-hooks": {
          "hosted-status-check": "ci / ci",
          "push-policy": "hosted-merge-gate",
        },
      }),
    });
    const bootstrapSha = runGit(localOnly, "rev-parse", "HEAD");
    process.env["FAKE_GH_EXTRA_SUFFIXES"] =
      `commits/${bootstrapSha}/check-runs`;
    withFakeGh(
      localOnly,
      () => ({ status: 1 }),
      () => {
        const res = verifyMergeProof(localOnly, bootstrapSha, {
          url: "https://github.com/example/consumer.git",
        });
        assert.equal(res.ok, false);
        assert.match(res.reason, /not enforced/);
      },
    );
    withFakeGh(
      localOnly,
      (apiPath) => {
        if (apiPath === "repos/example/consumer/rules/branches/main")
          return { status: 0, body: ruleset("Repository", "example/consumer") };
        if (
          apiPath ===
          `repos/example/consumer/commits/${bootstrapSha}/check-runs`
        )
          return {
            status: 0,
            body: {
              check_runs: [
                {
                  name: "ci / ci",
                  status: "completed",
                  conclusion: "success",
                  app: { id: 15368 },
                },
              ],
            },
          };
        return { status: 1 };
      },
      () => {
        assert.deepEqual(
          verifyMergeProof(localOnly, bootstrapSha, {
            url: "https://github.com/example/consumer.git",
          }),
          {
            ok: true,
            mode: "hosted",
            context: "ci / ci",
            sha: bootstrapSha,
          },
        );
      },
    );
  } finally {
    if (prevRecord === undefined) delete process.env["BPS_PREPUSH_PASSED_FILE"];
    else process.env["BPS_PREPUSH_PASSED_FILE"] = prevRecord;
    if (prevExtra === undefined) delete process.env["FAKE_GH_EXTRA_SUFFIXES"];
    else process.env["FAKE_GH_EXTRA_SUFFIXES"] = prevExtra;
  }
});
