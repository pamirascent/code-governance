// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Exercise Wave 8 and 9 policy pairs through the public registry and configuration.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAll, applyAllowlist, loadConfig } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

const sql = "db/migrations/20261219120000_demo_data_01.sql";
const route = "src/routes.ts";
const workflow = ".github/workflows/ci.yml";
const copy = "ui/title.tsx";
const cleanRoute = '{path:"/singularity",gate:"OWNER_INTERNAL_ONLY"}';
const shell = "apps/portal/index.html";
/** @param {string} path @param {string} body @param {object} [config] */
async function scan(path, body, config = {}) {
  return findAll(
    await repo(
      {
        [path]: body,
        "buildproveship-guardrails.json": JSON.stringify(config),
      },
      { skill: false },
    ),
  );
}

/** @type {[string,string,string,string,object?][]} */
const cases = [
  [
    "v8-no-root",
    "packages/ui-web/src/v8/theme.scss",
    "/* :root {} */ html.bps-ui-v8 { content: ':root'; }",
    "a,\n:root[data-x] {}",
  ],
  [
    "v8-no-root",
    "theme/a.css",
    ".bps-ui-v8 {}",
    "@media print { :root {} }",
    { wave89: { v8Paths: ["theme/*.css"] } },
  ],
  [
    "shell-strict-csp",
    shell,
    '<script src="/a.js"></script>',
    "<script>init()</script>",
  ],
  [
    "shell-strict-csp",
    "src/auth/Page.tsx",
    "<main className='x'/>",
    "<main dangerouslySetInnerHTML={data}/>",
  ],
  [
    "shell-strict-csp",
    "src/shell/App.tsx",
    "<main data-style='x'/>",
    "<main style={{top:1}}/>",
  ],
  [
    "shell-strict-csp",
    shell,
    "<!-- <div style='x'> -->",
    "<div\n style = 'x'>",
  ],
  ["community-name", copy, "<b>Community Labs</b>", "<b>QA Community Labs</b>"],
  [
    "community-name",
    "docs/history.md",
    "<!-- migration-note: former label -->\nQA Community",
    "<!-- ordinary -->\nQA Community",
  ],
  ["peer-grade-copy", copy, "<b>Retry</b>", "<b>Stop guessing</b>"],
  [
    "peer-grade-copy",
    "copy/en.json",
    '{"ok":"Retry"}',
    '{"bad":"Try harder"}',
    { wave89: { denyPhrases: ["try harder"] } },
  ],
  ["pg17-migration-name", "migrations/invalid.sql", "", "SELECT 1"],
  [
    "pg17-force-rls",
    sql,
    "CREATE TABLE app.t(tenant_id uuid); ALTER TABLE app.t FORCE ROW LEVEL SECURITY;",
    'CREATE TABLE app.t("workspace_id" uuid); -- ALTER TABLE app.t FORCE ROW LEVEL SECURITY;\nALTER TABLE other.t FORCE ROW LEVEL SECURITY;',
  ],
  [
    "pg17-no-database-create",
    sql,
    "GRANT CONNECT ON DATABASE d TO app;",
    "GRANT CONNECT, CREATE ON DATABASE d TO app;",
  ],
  [
    "pg17-no-public",
    sql,
    "-- GRANT ALL TO PUBLIC;\nGRANT SELECT ON public.t TO app;",
    "GRANT SELECT ON t\n TO app, PUBLIC;",
  ],
  [
    "pg17-schema",
    sql,
    'CREATE SCHEMA IF NOT EXISTS "app";',
    'CREATE SCHEMA "vra";',
    { wave89: { allowedSchemas: ["app"] } },
  ],
  [
    "owner-internal-only",
    route,
    "const r=" + cleanRoute,
    'const r={path:"/singularity"}; // OWNER_INTERNAL_ONLY',
  ],
  [
    "owner-internal-only",
    "products/founder-os/manifest.ts",
    'export default {guard:"OWNER_INTERNAL_ONLY"}',
    'export default {guard:"OWNER_INTERNAL_ONLY",public:true}',
  ],
  [
    "owner-internal-only",
    route,
    'const r={path:"/founder-os",gate:"PRIVATE"}',
    'const r={path:"/founder-os",gate:"PRIVATE",requiresAuth:false}',
    { wave89: { ownerGates: ["PRIVATE"] } },
  ],
  [
    "affected-tests-only",
    workflow,
    "jobs:\n  test:\n    steps:\n      - run: pnpm run check:affected",
    "jobs:\n  test:\n    steps:\n      - run: pnpm run check",
  ],
  [
    "owner-internal-only",
    route,
    "const routes=[" + cleanRoute + "]",
    "const routes=[" + cleanRoute + ', {path:"/founder-os"}]',
  ],
  [
    "owner-internal-only",
    "src/app.ts",
    'app.get("/founder-os", OWNER_INTERNAL_ONLY, handler)',
    'app.get("/founder-os",handler)',
  ],
  [
    "owner-internal-only",
    "src/App.tsx",
    '<Route path="/singularity" gate={OWNER_INTERNAL_ONLY}/>',
    '<Route path="/singularity" gate={OWNER_INTERNAL_ONLY} public/>',
  ],
  [
    "owner-internal-only",
    "manifest.json",
    '{"id":"founder-os","gate":"OWNER_INTERNAL_ONLY"}',
    '{"id":"founder-os","gate":"OWNER_INTERNAL_ONLY","allowAnonymous":true}',
  ],
  [
    "owner-internal-only",
    route,
    "const r=" + cleanRoute,
    'const r={path:"/singularity",gate:"OWNER_INTERNAL_ONLY",...options}',
  ],
  [
    "shell-strict-csp",
    "apps/portal/render.ts",
    'const html = "<script src=/a.js></script>"',
    'const html = "<script>init()</script>"',
  ],
  [
    "pg17-force-rls",
    sql,
    "CREATE TABLE shared(id uuid);",
    "CREATE TABLE t(id int, tenant_id uuid); ALTER TABLE t ENABLE ROW LEVEL SECURITY;",
  ],
  [
    "pg17-no-public",
    sql,
    "SELECT 'GRANT ALL TO PUBLIC';",
    "GRANT USAGE ON SCHEMA public TO PUBLIC;",
  ],
  [
    "pg17-schema",
    sql,
    "CREATE SCHEMA public;",
    "CREATE SCHEMA IF NOT EXISTS vra;",
  ],
  [
    "affected-tests-only",
    workflow,
    "run: node checked-test.mjs 900 -- pnpm run check",
    "run: |\n  echo ok\n  pnpm run check",
  ],
  ...[
    "Obviously",
    "Even a non-coder",
    "For dummies",
    "You should have saved",
  ].map(
    (phrase) =>
      /** @type {[string,string,string,string]} */ ([
        "peer-grade-copy",
        copy,
        "<p>Save changes</p>",
        "<p>" + phrase + "</p>",
      ]),
  ),
];
for (const [i, [rule, path, good, bad, config]] of cases.entries()) {
  test(`[W89-${i + 1}] ${rule} rejects violation and accepts control`, async () => {
    const hits = (await scan(path, bad, config)).filter((f) => f.rule === rule);
    assert.equal(hits.length, 1);
    assert.equal(
      hits[0]?.severity,
      rule === "affected-tests-only" ? "warning" : undefined,
    );
    assert.deepEqual(
      (
        await scan(rule === "pg17-migration-name" ? sql : path, good, config)
      ).filter((f) => f.rule === rule),
      [],
    );
  });
}
test("[W89-34] CSP exemption covers one matched instance and rejects globs", async () => {
  const entry = {
    rule: "shell-strict-csp",
    path: shell,
    match: "inlineBoot()",
    max: 1,
    reason: "One transitional shell script pending removal.",
  };
  const root = await repo(
    {
      [shell]: "<script>inlineBoot()</script>\n<script>inlineBoot()</script>",
      "buildproveship-guardrails.json": JSON.stringify({ allow: [entry] }),
    },
    { skill: false },
  );
  const findings = (await findAll(root)).filter((f) => f.rule === entry.rule);
  const result = applyAllowlist(findings, loadConfig(root).allow ?? []);
  assert.equal(result.allowed, 1);
  assert.equal(result.reported[0]?.line, 2);
  await assert.rejects(
    scan(shell, "", { allow: [{ ...entry, path: "**/*" }] }),
    /pattern/,
  );
  await assert.rejects(
    scan(copy, "", { allow: [{ ...entry, rule: "community-name" }] }),
    /allowed values/,
  );
});
test("[W89-35] explicit enforcement promotes the lane warning", async () => {
  const findings = await scan(workflow, "run: pnpm run check", {
    enforce: ["affected-tests-only"],
  });
  assert.deepEqual(
    findings
      .filter((f) => f.rule === "affected-tests-only")
      .map((f) => f.severity),
    [undefined],
  );
});

test("[W89-36] routine lane distinguishes shell commands from examples and release jobs", async () => {
  const body =
    "run: |\n  echo pnpm run check\n  # pnpm run check\n  pnpm run check";
  for (const [path, lines] of /** @type {[string,number[]][]} */ ([
    [workflow, [4]],
    [".github/workflows/release.yml", []],
  ])) {
    assert.deepEqual(
      (await scan(path, body))
        .filter((f) => f.rule === "affected-tests-only")
        .map((f) => f.line),
      lines,
    );
  }
});

test("[W89-37] a manifest gate cannot cover an anonymous relative route", async () => {
  const result = await scan(
    "manifest.ts",
    'export default {id:"singularity",guard:"OWNER_INTERNAL_ONLY",portalRoutes:[\n{prefix:"/tools",public:true},\n{prefix:"/reports",guard:"OWNER_INTERNAL_ONLY"}]}',
  );
  assert.deepEqual(
    result.filter((f) => f.rule === "owner-internal-only").map((f) => f.line),
    [2],
  );
});

test("[W89-38] pg17-migration-name accepts kebab-case and snake_case product scopes", async () => {
  for (const path of [
    "migrations/20261219082000_enterprise-security-compliance_001.sql",
    "migrations/20261219081000_singularity-adaptive-voice_001.sql",
    "migrations/20261219083000_demo_data_001.sql",
  ]) {
    const hits = (await scan(path, "SELECT 1;")).filter(
      (f) => f.rule === "pg17-migration-name",
    );
    assert.deepEqual(hits, [], path);
  }
  for (const bad of [
    "migrations/20261219082000_-leading_001.sql",
    "migrations/20261219082000_Upper_001.sql",
    "migrations/invalid.sql",
  ]) {
    const hits = (await scan(bad, "SELECT 1;")).filter(
      (f) => f.rule === "pg17-migration-name",
    );
    assert.equal(hits.length, 1, bad);
  }
});

test("[W89-39] pg17-force-rls recognizes DO $$ FOREACH EXECUTE format loops without weakening enforcement", async () => {
  const path =
    "migrations/20261219082000_enterprise-security-compliance_001.sql";
  const hardened = [
    "CREATE TABLE IF NOT EXISTS public.esc_a (workspace_id uuid NOT NULL);",
    "CREATE TABLE IF NOT EXISTS public.esc_b (workspace_id uuid NOT NULL);",
    "DO $$",
    "DECLARE tbl text;",
    "BEGIN",
    "  FOREACH tbl IN ARRAY ARRAY['esc_a', 'esc_b'] LOOP",
    "    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);",
    "    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);",
    "    EXECUTE format($policy$CREATE POLICY p ON public.%I USING (true)$policy$, tbl);",
    "  END LOOP;",
    "END $$;",
  ].join("\n");
  assert.deepEqual(
    (await scan(path, hardened)).filter((f) => f.rule === "pg17-force-rls"),
    [],
  );

  const missingOne = hardened.replace("'esc_a', 'esc_b'", "'esc_a'");
  assert.equal(
    (await scan(path, missingOne)).filter((f) => f.rule === "pg17-force-rls")
      .length,
    1,
  );

  const enableOnly = hardened.replace(
    "    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);\n",
    "",
  );
  assert.equal(
    (await scan(path, enableOnly)).filter((f) => f.rule === "pg17-force-rls")
      .length,
    2,
  );

  const noForce = hardened.replace(
    "FORCE ROW LEVEL SECURITY",
    "NO FORCE ROW LEVEL SECURITY",
  );
  assert.ok(
    (await scan(path, noForce)).filter((f) => f.rule === "pg17-force-rls")
      .length >= 1,
  );

  const commentedOut = hardened.replace(
    "    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);",
    "    -- EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);",
  );
  assert.equal(
    (await scan(path, commentedOut)).filter((f) => f.rule === "pg17-force-rls")
      .length,
    2,
  );
});
