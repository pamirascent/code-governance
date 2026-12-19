// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Exercise AR-074 to AR-084 and DR-128 static guardrail rules and negative controls through findAll.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyAllowlist, findAll, loadConfig } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const retiredPro = ["gemini", "2.5", "pro"].join("-");
const retiredOmni = ["gemini", "omni", "1.1", "flash"].join("-");
const retiredEmbed = ["gemini", "embedding", "2", "preview"].join("-");
const devSecretPath = ["", "secrets", "gemini-api-key"].join("/");

/**
 * @param {Record<string, string>} files
 * @param {string} rule
 */
async function hitsFor(files, rule) {
  const root = await repo(files, { skill: false });
  return (await findAll(root))
    .filter((f) => f.rule === rule)
    .map((f) => [f.path, f.line]);
}

describe("AR-074 to AR-084 and DR-128 guardrails", () => {
  test("no-deprecated-dec2026-gemini-models flags retired Dec 2026 Gemini strings in runtime code only", async () => {
    const badTs = `export const router = "${retiredPro}";\n`;
    const badTpl = `export const media = \`models/${retiredOmni}\`;\n`;
    const badPy = `EMBED_MODEL = "${retiredEmbed}"\n`;
    const clean = [
      `// Retired: ${retiredPro}`,
      `type OldModel = "${retiredPro}";`,
      'export const primary = "gemini-4-hydrogen";',
      'export const media = "gemini-omni-1.2-flash";',
      'export const embed = "gemini-embedding-2";',
      "",
    ].join("\n");
    const cleanPy = [
      `# Migrated off ${retiredEmbed}`,
      'EMBED_MODEL = "gemini-embedding-2"',
      "",
    ].join("\n");

    const hits = await hitsFor(
      {
        "src/ai/router.ts": badTs,
        "src/ai/media.ts": badTpl,
        "workers/embed.py": badPy,
        "safe/src/ai/router.ts": clean,
        "safe/workers/embed.py": cleanPy,
        "tests/ai/router.ts": badTs,
        "src/ai/router.test.ts": badTs,
        "changelog/ai.ts": badTs,
        "docs/models.md": `${retiredPro}\n`,
      },
      "no-deprecated-dec2026-gemini-models",
    );
    assert.deepEqual(hits, [
      ["src/ai/media.ts", 1],
      ["src/ai/router.ts", 1],
      ["workers/embed.py", 1],
    ]);
  });

  test("no-personal-secret-path-in-deploy blocks local POC secret paths in Terraform, Dockerfile, deploy and hosted runtime", async () => {
    const badTf = `locals {\n  key_file = "${devSecretPath}"\n}\n`;
    const badDocker = `FROM node:24-slim\nCOPY secrets/gemini-api-key /etc/gemini/key\n`;
    const badHosted = [
      'import { readFileSync } from "node:fs";',
      `export const k = readFileSync("/Users/dev/BPS${devSecretPath}", "utf8");`,
      "",
    ].join("\n");
    const badDeploy = 'GEMINI_KEY="$(cat ~/secrets/gemini-api-key)"\n';

    const hits = await hitsFor(
      {
        "infra/main.tf": badTf,
        "ops/prod/Dockerfile": badDocker,
        "apps/hosted/gemini.ts": badHosted,
        "deploy/uat.sh": badDeploy,
        "safe/infra/main.tf":
          `# never ${devSecretPath}\n` +
          'data "aws_secretsmanager_secret" "gemini" {\n' +
          '  name = "bps/uat/gemini-api-key"\n}\n',
        "safe/ops/prod/Dockerfile":
          "FROM node:24-slim\nENV SECRET_MOUNT=/run/secrets/gemini_api_key\n",
        "safe/apps/hosted/gemini.ts":
          `// local POC was ${devSecretPath}\n` +
          'export const ssmPath = "/bps/uat/gemini-api-key";\n' +
          'export const containerKey = "/var/run/secrets/kubernetes.io/token";\n',
        "safe/deploy/uat.sh":
          'aws secretsmanager get-secret-value --secret-id "bps/uat/gemini-api-key"\n',
        "tests/infra/main.tf": badTf,
        "changelog/infra/main.tf": badTf,
      },
      "no-personal-secret-path-in-deploy",
    );
    assert.deepEqual(hits, [
      ["apps/hosted/gemini.ts", 2],
      ["deploy/uat.sh", 1],
      ["infra/main.tf", 2],
      ["ops/prod/Dockerfile", 2],
    ]);
  });

  test("no-mutable-hive-version-overwrite detects SQL UPDATE/DELETE and ORM mutations on immutable Hive and audit tables", async () => {
    const badSql = [
      "-- safe comment: UPDATE hive_doc_versions",
      "UPDATE hive_doc_versions SET body = 'v2' WHERE id = 1;",
      "DELETE FROM ledger_audit_events WHERE id = 2;",
      "",
    ].join("\n");
    const badTs = [
      "export async function overwrite(db: any, tx: any, id: string) {",
      "  await db.execute(\"UPDATE public.hive_video_versions SET status = 'x'\");",
      "  await tx.delete(hiveVideoVersions);",
      "}",
      "",
    ].join("\n");
    const safeSql = [
      "INSERT INTO hive_doc_versions (id, parent_version_id) VALUES (2, 1);",
      "SELECT * FROM hive_video_versions WHERE id = $1;",
      "UPDATE hive_docs SET current_version_id = $1 WHERE id = $2;",
      "REVOKE UPDATE, DELETE ON hive_doc_versions FROM app_user;",
      "CREATE POLICY deny_upd ON ledger_audit_events FOR UPDATE USING (false);",
      "CREATE TRIGGER guard BEFORE UPDATE OR DELETE ON hive_video_versions EXECUTE FUNCTION deny();",
      "ALTER TABLE refs ADD CONSTRAINT fk FOREIGN KEY (v) REFERENCES hive_doc_versions(id) ON DELETE RESTRICT;",
      "",
    ].join("\n");
    const safeTs = [
      "// UPDATE hive_doc_versions SET body = 'x'",
      'export const q = "SELECT id FROM ledger_audit_events";',
      "export const u = (db: any) => db.update(hiveDocs).set({ title: 'ok' });",
      "",
    ].join("\n");

    const hits = await hitsFor(
      {
        "migrations/001.sql": badSql,
        "products/hive/repo.ts": badTs,
        "safe/migrations/001.sql": safeSql,
        "safe/products/hive/repo.ts": safeTs,
        "tests/hive.sql": badSql,
        "fixtures/hive.ts": badTs,
        "products/hive/repo.test.ts": badTs,
        "changelog/migrations/001.sql": badSql,
      },
      "no-mutable-hive-version-overwrite",
    );
    assert.deepEqual(hits, [
      ["migrations/001.sql", 2],
      ["migrations/001.sql", 3],
      ["products/hive/repo.ts", 2],
      ["products/hive/repo.ts", 3],
    ]);
  });

  test("no-prod-import-from-devdeps flags runtime imports of dev-only packages and respects monorepo manifests and exclusions", async () => {
    const rootPkg = JSON.stringify({
      name: "monorepo-root",
      dependencies: { zod: "^4.6.7" },
      devDependencies: {
        typescript: "^5.9.3",
        "@axe-core/playwright": "^4.10.0",
        undici: "^7.0.0",
        yaml: "^2.9.0",
      },
    });
    const workerPkg = JSON.stringify({
      name: "@bps/worker",
      dependencies: { yaml: "^2.9.0" },
      devDependencies: { fflate: "^0.8.2" },
    });
    const badHosted = [
      'import ts from "typescript";',
      'const { AxeBuilder } = require("@axe-core/playwright");',
      "export { ts, AxeBuilder };",
      "",
    ].join("\n");
    const badWorker = [
      'import { parse } from "yaml";',
      'import { zipSync } from "fflate";',
      'const u = await import("undici");',
      "export { parse, zipSync, u };",
      "",
    ].join("\n");
    const safeHosted = [
      'import type ts from "typescript";',
      'import { type SourceFile } from "typescript";',
      'import { z } from "zod";',
      'import { readFileSync } from "node:fs";',
      "export const schema = z.string();",
      "export type Helper = ts.Node | SourceFile;",
      "export { readFileSync };",
      "",
    ].join("\n");

    const hits = await hitsFor(
      {
        "package.json": rootPkg,
        "apps/worker/package.json": workerPkg,
        "apps/hosted/server.ts": badHosted,
        "apps/worker/src/run.ts": badWorker,
        "safe/apps/hosted/server.ts": safeHosted,
        "apps/hosted/server.test.ts": badHosted,
        "apps/hosted/server.spec.tsx": badHosted,
        "scripts/build.ts": badHosted,
        "build-assets.ts": badHosted,
        "vite.config.ts": badHosted,
        "tests/apps/hosted/server.ts": badHosted,
        "changelog/apps/hosted/server.ts": badHosted,
      },
      "no-prod-import-from-devdeps",
    );
    assert.deepEqual(hits, [
      ["apps/hosted/server.ts", 1],
      ["apps/hosted/server.ts", 2],
      ["apps/worker/src/run.ts", 2],
      ["apps/worker/src/run.ts", 3],
    ]);
  });

  test("no-anti-download-copy-on-app-goal detects anti-install copy when campaignGoal is app_downloads", async () => {
    const badJson = JSON.stringify(
      {
        campaignGoal: "app_downloads",
        scenes: [
          {
            caption:
              "One tap in Safari gets you straight inside — no app download",
          },
        ],
      },
      null,
      2,
    );
    const badYaml = [
      "campaignGoal: app_downloads",
      "scenes:",
      '  - cta: "Browser only access"',
      "",
    ].join("\n");
    const badTsx = [
      "export function Scene({ campaignGoal }: { campaignGoal: string }) {",
      "  return campaignGoal === 'app_downloads' ? <span>No app download</span> : <span>Web</span>;",
      "}",
      "",
    ].join("\n");
    const safeJson = JSON.stringify(
      {
        campaigns: [
          {
            campaignGoal: "web_signup",
            cta: "No app download required — browser only",
          },
          {
            campaignGoal: "app_downloads",
            cta: "Download Partay on iOS & Android",
          },
        ],
      },
      null,
      2,
    );
    const safeTsx = [
      "export function Scene({ campaignGoal }: { campaignGoal: string }) {",
      "  return campaignGoal === 'app_downloads' ? <span>Get the app</span> : <span>Browser only</span>;",
      "}",
      "",
    ].join("\n");

    const hits = await hitsFor(
      {
        "promo/partay.manifest.json": badJson,
        "promo/campaign.yaml": badYaml,
        "src/promo/Scene.tsx": badTsx,
        "safe/promo/partay.manifest.json": safeJson,
        "safe/src/promo/Scene.tsx": safeTsx,
        "tests/promo/partay.manifest.json": badJson,
        "changelog/promo.yaml": badYaml,
      },
      "no-anti-download-copy-on-app-goal",
    );
    assert.deepEqual(hits, [
      ["promo/campaign.yaml", 3],
      ["promo/partay.manifest.json", 5],
      ["src/promo/Scene.tsx", 2],
    ]);
  });

  test("no-unbounded-shell-sleep catches sleep >= 60 polling loops in agent and workflow scripts", async () => {
    const badWorkflow = [
      "on: workflow_dispatch",
      "jobs:",
      "  watch:",
      "    runs-on: ubuntu-24.04",
      "    steps:",
      "      - run: |",
      "          while true; do",
      "            gh pr checks",
      "            sleep 60",
      "          done",
      "      - run: for i in 1 2; do check; sleep 120; done",
      "",
    ].join("\n");
    const badAgentSh = [
      "#!/usr/bin/env bash",
      "INTERVAL=90",
      "until ready; do",
      '  sleep "$INTERVAL"',
      "done",
      "while :; do sleep 2m; done",
      "",
    ].join("\n");
    const badAgentTs = [
      'import { execSync } from "node:child_process";',
      'execSync("while true; do poll; sleep 60; done");',
      "",
    ].join("\n");
    const safeWorkflow = [
      "on: workflow_dispatch",
      "jobs:",
      "  watch:",
      "    runs-on: ubuntu-24.04",
      "    steps:",
      "      - run: |",
      "          for attempt in $(seq 1 30); do",
      "            curl -sf https://example.com && break",
      "            sleep 30",
      "          done",
      "          # while true; do sleep 60; done",
      '          echo "while true; do sleep 60; done"',
      "",
    ].join("\n");
    const safeAgentSh = [
      "#!/usr/bin/env bash",
      "sleep 60",
      "for i in 1 2 3; do check && break; sleep 15; done",
      "",
    ].join("\n");

    const hits = await hitsFor(
      {
        ".github/workflows/watch.yml": badWorkflow,
        "agents/poll.sh": badAgentSh,
        "scripts/agent-loop.ts": badAgentTs,
        ".github/workflows/safe.yml": safeWorkflow,
        "agents/safe.sh": safeAgentSh,
        "tests/agents/poll.sh": badAgentSh,
        "changelog/agents/poll.sh": badAgentSh,
      },
      "no-unbounded-shell-sleep",
    );
    assert.deepEqual(hits, [
      [".github/workflows/watch.yml", 9],
      [".github/workflows/watch.yml", 11],
      ["agents/poll.sh", 4],
      ["agents/poll.sh", 6],
      ["scripts/agent-loop.ts", 2],
    ]);
  });

  test("new AR-074 to AR-084 and DR-128 rules are allowlistable via guardrails config schema", async () => {
    const allow = [
      "no-deprecated-dec2026-gemini-models",
      "no-personal-secret-path-in-deploy",
      "no-mutable-hive-version-overwrite",
      "no-prod-import-from-devdeps",
      "no-anti-download-copy-on-app-goal",
      "no-unbounded-shell-sleep",
    ].map((rule) => ({
      rule,
      path: "**/*",
      reason: "Approved synthetic allowlist check for new rule coverage",
    }));
    const root = await repo({
      ".npmrc": "ignore-scripts=true\n",
      "src/ai/router.ts": `export const model = "${retiredPro}";\n`,
      "infra/main.tf": `source = "${devSecretPath}"\n`,
      "migrations/20261219000000_hive_01.sql":
        "UPDATE hive_doc_versions SET body = 'x';\n",
      "package.json": JSON.stringify({
        devDependencies: { typescript: "^5.9.3" },
      }),
      "src/runtime.ts": 'import ts from "typescript";\nexport { ts };\n',
      "promo/manifest.json": JSON.stringify({
        campaignGoal: "app_downloads",
        cta: "Browser only",
      }),
      "agents/poll.sh": "while true; do sleep 60; done\n",
      "buildproveship-guardrails.json": JSON.stringify({ allow }),
    });
    const config = loadConfig(root);
    const findings = (await findAll(root, config)).filter(
      (f) => f.severity !== "warning",
    );
    const { reported, allowed } = applyAllowlist(findings, config.allow ?? []);
    assert.deepEqual(reported, []);
    assert.equal(allowed, 6);
  });

  test("handles additional syntax edge cases across all 6 new rules", async () => {
    const root = await repo(
      {
        ".npmrc": "ignore-scripts=true\n",
        ".env.production": `GEMINI_KEY_FILE=${devSecretPath}\n`,
        "docker-compose.prod.yml":
          "services:\n  api:\n    environment:\n      - KEY=/app/secrets/gemini-api-key\n",
        "products/hive/extra.ts": [
          "export const m = db.execute(`",
          "  DELETE FROM ledger_audit_events",
          "  WHERE id = 1",
          "`);",
          "",
        ].join("\n"),
        "package.json": JSON.stringify({
          dependencies: { zod: "^4.6.7" },
          devDependencies: { yaml: "^2.9.0" },
        }),
        "src/reexport.ts": 'export { parse } from "yaml";\n',
        "safe/src/reexport-type.ts": 'export type { Document } from "yaml";\n',
        "src/promo/Switch.tsx": [
          "export function banner(campaignGoal: string) {",
          "  switch (campaignGoal) {",
          '    case "app_downloads":',
          '      return "Browser only";',
          "    default:",
          '      return "No app download";',
          "  }",
          "}",
          "",
        ].join("\n"),
        "agents/unquoted.sh": [
          "DELAY=120",
          "while ! ready; do",
          "  case $x in done) echo ok;; esac",
          "  sleep ${DELAY}",
          "done",
          "",
        ].join("\n"),
      },
      { skill: false },
    );
    const ruleSet = new Set([
      "no-personal-secret-path-in-deploy",
      "no-mutable-hive-version-overwrite",
      "no-prod-import-from-devdeps",
      "no-anti-download-copy-on-app-goal",
      "no-unbounded-shell-sleep",
    ]);
    const hits = (await findAll(root))
      .filter((f) => ruleSet.has(f.rule))
      .map((f) => [f.rule, f.path, f.line]);
    assert.deepEqual(hits, [
      ["no-personal-secret-path-in-deploy", ".env.production", 1],
      ["no-personal-secret-path-in-deploy", "docker-compose.prod.yml", 4],
      ["no-mutable-hive-version-overwrite", "products/hive/extra.ts", 2],
      ["no-prod-import-from-devdeps", "src/reexport.ts", 1],
      ["no-anti-download-copy-on-app-goal", "src/promo/Switch.tsx", 4],
      ["no-unbounded-shell-sleep", "agents/unquoted.sh", 4],
    ]);
  });
});
