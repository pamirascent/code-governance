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
  hostedPushCommand,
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
    for (const repo of [
      "buildproveship/buildproveship",
      "buildproveship/frontend-ui",
      "BuildProveShip/Frontend-UI",
      "example/consumer",
    ]) {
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

/**
 * @param {{ "hosted-status-check": string, "push-policy"?: string }} hooks
 * @param {string} [name]
 */
function hostedPkg(hooks, name = "consumer") {
  return {
    name,
    scripts: { check: "exit 1", "check:push": "echo quick" },
    "buildproveship-hooks": hooks,
  };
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

test("generalizes hosted-merge-gate across consumer repos and ordinary config, lockfile, and script edits", () => {
  const trustedQuick = "npm run format:check && npm run lint";
  const basePkg = {
    name: "consumer",
    scripts: { check: "npm test", "check:push": trustedQuick },
    "buildproveship-hooks": {
      "hosted-status-check": "verify / pr",
      "push-policy": "hosted-merge-gate",
    },
  };
  const work = initHostedRepo({
    "package.json": JSON.stringify(basePkg),
    "package-lock.json": '{"lockfileVersion":3}\n',
  });

  checkoutBranch(work, "feature/RRDPLAT-114-deps-and-configs", {
    "package.json": JSON.stringify({
      ...basePkg,
      dependencies: { zod: "^4.0.0" },
    }),
    "package-lock.json": '{"lockfileVersion":3,"packages":{"a":{}}}\n',
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "scripts/helper.js": "export const x = 1;\n",
    "tsconfig.json": '{"compilerOptions":{"strict":true}}\n',
    "eslint.config.js": "export default [];\n",
    "vitest.config.ts": "export default {};\n",
    "buildproveship-guardrails.json": '{"allow":[]}\n',
  });

  withFakeGh(
    work,
    (apiPath) =>
      apiPath === "repos/buildproveship/frontend-ui/rules/branches/main"
        ? {
            status: 0,
            body: ruleset(
              "Repository",
              "buildproveship/frontend-ui",
              "verify / pr",
            ),
          }
        : { status: 1 },
    () => {
      assert.deepEqual(
        hostedPushCommand(
          work,
          "origin",
          "git@github.com:buildproveship/frontend-ui.git",
          trustedQuick,
        ),
        { command: "pnpm", args: ["run", "--silent", "check:push"] },
      );
    },
  );
});

test("hosted-merge-gate runs the protected origin/main script when a branch edits or removes check:push", () => {
  const trustedQuick = "echo trusted quick";
  const basePkg = {
    name: "consumer",
    scripts: { check: "exit 1", "check:push": trustedQuick },
    "buildproveship-hooks": {
      "hosted-status-check": "ci / ci",
      "push-policy": "hosted-merge-gate",
    },
  };
  const work = initHostedRepo({ "package.json": JSON.stringify(basePkg) });
  checkoutBranch(work, "feature/RRDPLAT-114-edited-check-push", {
    "package.json": JSON.stringify({
      ...basePkg,
      scripts: { check: "exit 1", "check:push": "echo hijacked" },
    }),
  });

  withFakeGh(
    work,
    (apiPath) =>
      apiPath === "repos/example/consumer/rules/branches/main"
        ? { status: 0, body: ruleset("Repository", "example/consumer") }
        : { status: 1 },
    () => {
      assert.deepEqual(
        hostedPushCommand(
          work,
          "origin",
          "https://github.com/example/consumer.git",
          "echo hijacked",
        ),
        { command: "sh", args: ["-c", trustedQuick] },
      );
      assert.deepEqual(
        hostedPushCommand(
          work,
          "origin",
          "https://github.com/example/consumer.git",
          undefined,
        ),
        { command: "sh", args: ["-c", trustedQuick] },
      );
    },
  );
});

test("hosted-merge-gate fails closed when GitHub ruleset and protection are absent or failing", () => {
  const pkg = {
    name: "buildproveship",
    scripts: { check: "exit 1", "check:push": "echo quick" },
    "buildproveship-hooks": {
      "hosted-status-check": "ci / ci",
      "push-policy": "hosted-merge-gate",
    },
  };
  const work = initHostedRepo({ "package.json": JSON.stringify(pkg) });
  checkoutBranch(work, "feature/RRDPLAT-114-unverified", {
    "src/app.js": "export const ok = true;\n",
  });

  for (const response of [{ status: 1 }, { status: 0, body: [] }]) {
    withFakeGh(
      work,
      (apiPath) =>
        apiPath.endsWith("rules/branches/main") ? response : { status: 1 },
      () => {
        assert.equal(
          hostedPushCommand(
            work,
            "origin",
            "git@github.com:buildproveship/buildproveship.git",
            "echo quick",
          ),
          undefined,
        );
      },
    );
  }
});

test("accepts organization rulesets and classic branch protection fallback while rejecting unverified apps", () => {
  const pkg = {
    name: "consumer",
    scripts: { check: "exit 1", "check:push": "echo quick" },
    "buildproveship-hooks": {
      "hosted-status-check": "ci / ci",
      "push-policy": "hosted-merge-gate",
    },
  };
  const work = initHostedRepo({ "package.json": JSON.stringify(pkg) });
  checkoutBranch(work, "feature/RRDPLAT-114-org-and-classic", {
    "README.md": "updated\n",
  });

  // Organization ruleset matching owner (and case-insensitive repo URL).
  withFakeGh(
    work,
    (apiPath) =>
      apiPath === "repos/BuildProveShip/Frontend-UI/rules/branches/main"
        ? { status: 0, body: ruleset("Organization", "buildproveship") }
        : { status: 1 },
    () => {
      assert.deepEqual(
        hostedPushCommand(
          work,
          "origin",
          "https://github.com/BuildProveShip/Frontend-UI.git",
          "echo quick",
        ),
        { command: "npm", args: ["run", "--silent", "check:push"] },
      );
    },
  );

  // Classic branch protection fallback with GitHub Actions app_id 15368.
  withFakeGh(
    work,
    (apiPath) => {
      if (apiPath === "repos/example/consumer/rules/branches/main")
        return { status: 0, body: [] };
      if (
        apiPath ===
        "repos/example/consumer/branches/main/protection/required_status_checks"
      )
        return {
          status: 0,
          body: { checks: [{ context: "ci / ci", app_id: 15368 }] },
        };
      return { status: 1 };
    },
    () => {
      assert.deepEqual(
        hostedPushCommand(
          work,
          "origin",
          "git@github.com:example/consumer.git",
          "echo quick",
        ),
        { command: "npm", args: ["run", "--silent", "check:push"] },
      );
    },
  );

  // Classic branch protection with null or non-Actions app_id must fail closed.
  for (const appId of [null, 1]) {
    withFakeGh(
      work,
      (apiPath) => {
        if (apiPath === "repos/example/consumer/rules/branches/main")
          return { status: 0, body: [] };
        return {
          status: 0,
          body: { checks: [{ context: "ci / ci", app_id: appId }] },
        };
      },
      () => {
        assert.equal(
          hostedPushCommand(
            work,
            "origin",
            "git@github.com:example/consumer.git",
            "echo quick",
          ),
          undefined,
        );
      },
    );
  }
});

test("keeps hosted-merge-gate on Tier 1 check:push for workflow/action/husky edits, falls back without push-policy, and fails closed on invalid configs", () => {
  const pkg = hostedPkg({
    "hosted-status-check": "ci / ci",
    "push-policy": "hosted-merge-gate",
  });
  const work = initHostedRepo({ "package.json": JSON.stringify(pkg) });

  for (const gateFile of [
    ".github/workflows/pr.yml",
    ".github/actions/setup/action.yml",
    ".husky/pre-push",
  ]) {
    checkoutBranch(work, "feature/RRDPLAT-114-gate-change", {
      [gateFile]: "changed\n",
    });
    withFakeGh(
      work,
      () => ({ status: 0, body: ruleset("Repository", "example/consumer") }),
      () => {
        assert.deepEqual(
          hostedPushCommand(
            work,
            "origin",
            "git@github.com:example/consumer.git",
            "echo quick",
          ),
          { command: "npm", args: ["run", "--silent", "check:push"] },
          gateFile,
        );
      },
    );
  }

  // Repos without "push-policy": "hosted-merge-gate" still fall back to full local check on GATE_INPUTS edits.
  const optInOnly = initHostedRepo({
    "package.json": JSON.stringify(
      hostedPkg({ "hosted-status-check": "ci / ci" }, "opt-in-consumer"),
    ),
  });
  checkoutBranch(optInOnly, "feature/RRDPLAT-114-opt-in-gate-change", {
    ".github/workflows/pr.yml": "changed\n",
  });
  withFakeGh(
    optInOnly,
    () => ({ status: 0, body: ruleset("Repository", "example/consumer") }),
    () => {
      assert.equal(
        hostedPushCommand(
          optInOnly,
          "origin",
          "git@github.com:example/consumer.git",
          "echo quick",
        ),
        undefined,
      );
    },
  );

  checkoutBranch(work, "feature/RRDPLAT-114-ordinary", {
    "src/a.js": "export const a = 1;\n",
  });
  withFakeGh(
    work,
    () => ({ status: 0, body: ruleset("Repository", "example/consumer") }),
    () => {
      assert.equal(
        hostedPushCommand(
          work,
          "upstream",
          "git@github.com:example/consumer.git",
          "echo quick",
        ),
        undefined,
      );
      assert.equal(
        hostedPushCommand(
          work,
          "origin",
          "git@gitlab.com:example/consumer.git",
          "echo quick",
        ),
        undefined,
      );
    },
  );

  // Unknown push-policy or branch-only opt-in must fail closed.
  const badPolicy = initHostedRepo({
    "package.json": JSON.stringify({
      ...pkg,
      "buildproveship-hooks": {
        "hosted-status-check": "ci / ci",
        "push-policy": "unknown-policy",
      },
    }),
  });
  checkoutBranch(badPolicy, "feature/RRDPLAT-114-bad-policy", {
    "src/a.js": "export const a = 1;\n",
  });
  withFakeGh(
    badPolicy,
    () => ({ status: 0, body: ruleset("Repository", "example/consumer") }),
    () => {
      assert.equal(
        hostedPushCommand(
          badPolicy,
          "origin",
          "git@github.com:example/consumer.git",
          "echo quick",
        ),
        undefined,
      );
    },
  );

  const branchOnly = initHostedRepo({
    "package.json": JSON.stringify({ scripts: { check: "exit 1" } }),
  });
  checkoutBranch(branchOnly, "feature/RRDPLAT-114-self-grant", {
    "package.json": JSON.stringify(pkg),
  });
  withFakeGh(
    branchOnly,
    () => ({ status: 0, body: ruleset("Repository", "example/consumer") }),
    () => {
      assert.equal(
        hostedPushCommand(
          branchOnly,
          "origin",
          "git@github.com:example/consumer.git",
          "echo quick",
        ),
        undefined,
      );
    },
  );
});

test("verifyMergeProof accepts green Cloud CI (ci / ci) on hosted-merge-gate repos without ~/.cache/bps-prepush-passed", () => {
  const pkg = {
    name: "buildproveship",
    scripts: { check: "exit 1", "check:push": "echo quick" },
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
  } finally {
    if (prevRecord === undefined) delete process.env["BPS_PREPUSH_PASSED_FILE"];
    else process.env["BPS_PREPUSH_PASSED_FILE"] = prevRecord;
    if (prevExtra === undefined) delete process.env["FAKE_GH_EXTRA_SUFFIXES"];
    else process.env["FAKE_GH_EXTRA_SUFFIXES"] = prevExtra;
  }
});
