// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: DR-081 copy extraction and AR-059 packaged rule fixtures.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join, dirname } from "node:path";
import { parse } from "yaml";
import { applyAllowlist } from "../guardrails/index.js";
import { screenPolicy } from "../guardrails/screen-policy.js";

/** @param {string} source @param {string} [path] @param {boolean} [enabled] */
function scan(source, path = "web/app.tsx", enabled = true) {
  return screenPolicy(
    { paths: [path], tracked: [path], read: () => source },
    {
      designSystem: {
        paths: ["**/*"],
        ...(enabled ? { respectfulCopyTone: true } : {}),
      },
    },
  ).filter((f) => f.rule === "respectful-copy-tone");
}

test("[G1-1] accepts respectful copy and code", () => {
  for (const copy of [
    "Simple mode",
    "Focused view",
    "View Details",
    "Engineering details",
    "Assistant",
    "Turn an idea into clear checklists, user flows, and screens",
    "Build from scratch or connect GitHub, Lovable, Cursor, Replit, or Bolt",
    "mobile layout issues",
    "/api/singularity/fix-finding",
    "color: red !important",
  ])
    assert.deepEqual(scan(JSON.stringify(copy)), []);
  assert.deepEqual(
    scan(`// RRDSCRUM-639
 import Singularity from "Singularity";
 type Mode = "Pro Mode";
 const view = !loading && <Panel className="bps-mode-toggle" id="HIVE-89" />;`),
    [],
  );
  for (const path of [
    "app.test.ts",
    "tests/foo.html",
    "a/generated/x.js",
    "design/library/x.md",
    "docs/design/x.md",
    "products/design-studio/web/hub-journeys-old.ts",
    "skills/buildproveship-code-quality/a.md",
  ])
    assert.deepEqual(scan('"Simple Vibe"', path), []);
  assert.deepEqual(scan('"Simple Vibe"', "app.ts", false), []);
});

test("[G1-2] flags customer-facing strings and markup", () => {
  for (const copy of [
    "Simple Vibe",
    "Pro details",
    "for the masses",
    "dead-simple",
    "zero scary Git",
    "ugly mobile layouts",
    "Fix with Singularity",
    "Singularity",
    "Like ChatGPT's Voice Dot",
    "HIVE-89",
    "RRDSCRUM-125",
    "Stronger QA",
    "Ready to ship!",
  ])
    assert.equal(scan(JSON.stringify(copy)).length, 1, copy);
  for (const [path, source] of Object.entries({
    "a.jsx": "<p>Simple Vibe</p>",
    "a.ts": "const label = 'Pro details'",
    "a.js": "const title = `Ready to ship!`",
    "a.json": '{"title":"Pro details"}',
    "a.html": "<!-- HIVE-89 --><p>Pro details</p>",
    "a.astro": '<button title="Pro details"/>',
    "a.md": "# Simple Vibe",
  }))
    assert.equal(scan(source, path).length, 1, path);
});

test("[G1-5] scopes reviewed exceptions to matching phrases", () => {
  const findings = scan(
    "<p>... for the masses</p>\\n<p>/start shows Pro details</p>",
    "web/a.html",
  );
  const { reported, allowed } = applyAllowlist(findings, [
    {
      rule: "respectful-copy-tone",
      path: "web/a.html",
      match: "for the masses",
      reason: "Reviewed quotation",
    },
  ]);
  assert.equal(allowed, 1);
  assert.deepEqual(
    reported.map((f) => f.text),
    ["Pro details"],
  );
  assert.equal(scan("<p>Welcome\nSimple\nVibe</p>", "web/a.html")[0]?.line, 2);
});
const rules = resolve("rules/semgrep-operations/ar059.yaml");
const fixtures = [
  [
    "cd.unbounded-download",
    "scripts/load-test.sh",
    "curl https://example.org",
    "curl --connect-timeout 5 --max-time 30 --retry 3 https://example.org",
  ],
  [
    "cd.approval-line-filter",
    "scripts/owner-approval.sh",
    "grep -i approved",
    "jq '.body == \"approved\"'",
  ],
  [
    "cd.unsafe-token",
    "scripts/aws-oidc-login.sh",
    'aws sts assume-role-with-web-identity --web-identity-token "$token"',
    "aws sts assume-role-with-web-identity --web-identity-token file://jwt",
    'curl --connect-timeout 5 --max-time 30 --retry 3 -H "Authorization: Bearer $token" https://example.org',
  ],
  [
    "cd.insecure-http",
    "run.sh",
    "curl -k https://example.org",
    "curl -f https://example.org",
  ],
  [
    "launch.no-decrypted-ssm-data",
    "data.tf",
    'data "aws_ssm_parameter" "x" {\n with_decryption = true\n}',
    'data "aws_ssm_parameter" "x" {\n with_decryption = false\n}',
  ],
  [
    "launch.no-plaintext-state-reference",
    "state.tf",
    "x = data.aws_ssm_parameter.header[0].value",
    "x = data.aws_ssm_parameter.header[0].arn",
  ],
  [
    "launch.no-fleet-postcondition",
    "fleet.tf",
    'data "aws_instances" "server" {\n lifecycle {\n postcondition {\n condition = false\n }\n }\n}',
    'data "aws_instances" "server" {}',
  ],
  [
    "launch.no-shell-string",
    "run.py",
    "import subprocess\nsubprocess.run(cmd, shell=True)",
    "import subprocess\nsubprocess.run(args, shell=False)",
  ],
  ["launch.no-shell-eval", "eval.sh", 'eval "$input"', 'echo "$input"'],
  [
    "launch.no-oneshot-restart",
    "launch.service",
    "[Service]\nType=oneshot\nRestart=on-failure",
    "[Service]\nType=oneshot\n[Other]\nRestart=on-failure",
    "[Service]\nRestart=on-failure\n\nType=oneshot",
  ],
  [
    "launch.no-single-byte-tail",
    "read.tftpl",
    "dd if=log bs=1",
    "dd if=log bs=4096",
  ],
];
test("[G1-3] packages every audited rule with a fixture pair", () => {
  const doc = parse(readFileSync(rules, "utf8"));
  assert.deepEqual(
    doc.rules.map((/** @type {{id:string}} */ r) => r.id),
    fixtures.map((f) => f[0]),
  );
});
test(
  "[G1-4] checks exact Semgrep findings by rule and path",
  { skip: !process.env.G1_SEMGREP },
  () => {
    const cwd = mkdtempSync(join(tmpdir(), "g1-fixtures-"));
    try {
      for (const column of [2, 3, 4]) {
        for (const row of fixtures) {
          const file = join(cwd, String(row[1]));
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, String(row[column] ?? row[3]) + "\n");
        }
        const output = JSON.parse(
          execFileSync(
            String(process.env.G1_SEMGREP),
            [
              "scan",
              "--strict",
              "--metrics=off",
              "--disable-version-check",
              "--no-rewrite-rule-ids",
              "--json",
              "--config",
              rules,
              ".",
            ],
            { cwd, encoding: "utf8" },
          ),
        );
        assert.deepEqual(output.errors, []);
        assert.deepEqual(
          output.results
            .map((/** @type {{check_id:string,path:string}} */ r) => [
              r.check_id,
              r.path,
            ])
            .sort(),
          fixtures
            .filter((row) => column !== 3 && row[column] !== undefined)
            .map((f) => f.slice(0, 2))
            .sort(),
        );
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);
