/*
Test classification: integration
Review status: Not Reviewed
Evidence: synthetic
Scope: Checks offline imports, policy, redaction, pagination and local execution without downloading scanners.
*/
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { join, resolve } from "node:path";
import {
  pythonProfile,
  customerRules,
  importScannerReport,
  legalDenial,
  runApprovedScanners,
  sastBundle,
  type ReportInput,
  type StreamResult,
} from "../src/approved-scanners.js";
import { aggregateFindings, compareRuns } from "../src/unified-findings.js";
import { parseGitleaksReport } from "../src/gitleaks-adapter.js";
import { pinnedRules } from "../src/sast-registry.js";
import { semgrepRefusal } from "../src/semgrep-adapter.js";
import { readPages } from "../src/scanner-pages.js";
const scope = {
  tenantId: "t",
  projectId: "p",
  sourceId: "s",
  jobId: "j",
  repository: "org/repo",
  attemptId: "a",
  commitSha: "a".repeat(40),
};
const files = {
  "a.py": "x",
  "a.kt": "val a=1",
  "A.java": "class A {}",
  "a.sh": "echo",
  "a.js": "x",
};
const pathRoot = resolve("fixture");
function input(
  engine: ReportInput["engine"],
  version: string,
  data: unknown,
): ReportInput {
  return {
    scope,
    files,
    pathRoot,
    engine,
    version,
    configVersion: "fixture",
    rulesetVersion: Object.hasOwn(customerRules, engine)
      ? customerRules[engine as keyof typeof customerRules]
      : "internal",
    raw: typeof data === "string" ? data : JSON.stringify(data),
  };
}
function first(result: StreamResult) {
  assert.equal(result.status, "completed");
  return ("pages" in result ? result.pages[0] : result).findings[0];
}
function sarif(name: string, version: string, uri: string, ruleId = "rule") {
  return {
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name, version } },
        results: [
          {
            ruleId,
            level: "warning",
            message: { text: "diagnostic" },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri },
                  region: { startLine: 1 },
                },
              },
            ],
          },
        ],
      },
    ],
  };
}
const denied = new RegExp(legalDenial);
await test("BPSCQ-2 pinned internal rules only, with separate engine and bundle decisions", () => {
  const { id } = (
    parse(
      readFileSync(
        join(
          import.meta.dirname,
          "../..",
          sastBundle.directory,
          "no-eval.yaml",
        ),
        "utf8",
      ),
    ) as { rules: { id: string }[] }
  ).rules[0];
  const version = sastBundle.engine.version;
  const log = sarif("Semgrep", version, "a.js", id);
  const run = log.runs[0];
  const rules = [...pinnedRules().keys()].map((id) => ({ id }));
  const driver = { ...run.tool.driver, rules };
  const approved = { ...run, tool: { driver } };
  const report = input("semgrep", version, { ...log, runs: [approved] });
  assert.throws(() => importScannerReport(report), denied);
  assert.equal(
    semgrepRefusal({
      executable: resolve("scanner"),
      ruleset: {
        source: "unapproved" as never,
        path: pathRoot,
        version: sastBundle.version,
      },
      audience: "customer",
    })?.refusal,
    legalDenial,
  );
  report.audience = "internal";
  assert.equal(first(importScannerReport(report)).ruleId, id);
  const reject = (data: unknown) => {
    assert.throws(
      () => importScannerReport({ ...report, raw: JSON.stringify(data) }),
      denied,
    );
  };
  for (const bad of [
    { ...driver, rules: undefined },
    { ...driver, rules: rules.slice(1) },
    { ...driver, rules: rules.map(() => rules[0]) },
    { ...driver, name: "Other" },
    { ...driver, rules: [{ id: "other" }, ...rules.slice(1)] },
  ])
    reject({ ...log, runs: [approved, { ...run, tool: { driver: bad } }] });
  reject({
    ...log,
    runs: [
      approved,
      { ...approved, results: [{ ...run.results[0], ruleId: "unknown" }] },
    ],
  });
  reject({ ...log, runs: [approved], results: [] });
  reject({ ...log, runs: [] });
  assert.equal(
    first(
      importScannerReport({
        ...report,
        raw: JSON.stringify({
          ...log,
          runs: [approved, { ...approved, results: [] }],
        }),
      }),
    ).ruleId,
    id,
  );
  const item = {
    check_id: id,
    path: "a.js",
    start: { line: 1 },
    end: { line: 1 },
    extra: { severity: "ERROR", message: "finding" },
  };
  const json = (result: unknown) =>
    importScannerReport({
      ...report,
      raw: JSON.stringify({ version, results: [result] }),
    });
  assert.equal(first(json(item)).ruleId, id);
  for (const license of ["GPL-3.0", "LGPL-2.1", "unknown", ""])
    assert.throws(
      () => json({ ...item, extra: { ...item.extra, metadata: { license } } }),
      denied,
    );
  assert.throws(() => json({ ...item, check_id: "unknown" }), denied);
  assert.throws(
    () => importScannerReport({ ...report, rulesetVersion: "other" }),
    denied,
  );
  assert.throws(
    () => importScannerReport({ ...report, engine: "unknown" as never }),
    denied,
  );
});
await test("BPSCQ-8 and BPSCQ-15 preserve SARIF locations and native rules", () => {
  for (const [name, version, file] of [
    ["detekt", "1.23.8", "a.kt"],
    ["pmd", "7.29.0", "A.java"],
    ["spotbugs", "4.10.5", "A.java"],
    ["checkstyle", "14.4.0", "A.java"],
  ] as const) {
    const report = input(name, version, sarif(name, version, file));
    if (name === "spotbugs" || name === "checkstyle") {
      assert.throws(() => importScannerReport(report), denied);
      report.audience = "internal";
    }
    const f = first(importScannerReport(report));
    assert.equal(f.path, file);
    assert.equal(f.ruleId, "rule");
    assert.throws(
      () =>
        importScannerReport({
          ...report,
          raw: JSON.stringify(sarif("other", version, file)),
        }),
      /Invalid scanner/,
    );
  }
  const kt = input("ktlint", "1.8.0", [
    {
      file: "a.kt",
      errors: [
        { line: 1, column: 1, message: "lint", rule: "standard:indent" },
      ],
    },
  ]);
  assert.equal(first(importScannerReport(kt)).nativeSeverity, "style");
});
await test("BPSCQ-9 ShellCheck JSON1 accepts safe levels and integral codes", () => {
  const shell = (code: number, level: string) =>
    importScannerReport({
      ...input("shellcheck", "0.11.0", {
        comments: [{ file: "a.sh", line: 1, level, code, message: "quote" }],
      }),
      audience: "internal",
    });
  assert.equal(first(shell(2086, "warning")).ruleId, "SC2086");
  assert.equal(shell(1.5, "warning").status, "incomplete");
  assert.equal(shell(1, "unknown").status, "incomplete");
  assert.throws(
    () => importScannerReport(input("shellcheck", "0.11.0", {})),
    denied,
  );
});
await test("BPSCQ-11 ESLint is rooted and checks counts and rule profile", () => {
  const eslint = input("eslint", "10.15.0", [
    {
      filePath: join(pathRoot, "a.js"),
      messages: [
        {
          ruleId: "no-undef",
          severity: 2,
          line: 1,
          column: 1,
          message: "unknown",
        },
      ],
      suppressedMessages: [],
      errorCount: 1,
      warningCount: 0,
      fatalErrorCount: 0,
      fixableErrorCount: 0,
      fixableWarningCount: 0,
    },
  ]);
  const f = first(importScannerReport(eslint));
  assert.deepEqual(
    [f.ruleId, f.nativeSeverity, f.path],
    ["no-undef", "error", "a.js"],
  );
  assert.throws(
    () => importScannerReport({ ...eslint, files: {} }),
    /Invalid scanner/,
  );
  assert.throws(
    () => importScannerReport({ ...eslint, rulesetVersion: "foreign" }),
    denied,
  );
});
await test("BPSCQ-12 fail closed without reflecting secret, match or JSON excerpts", () => {
  const marker = "synthetic-sensitive-value";
  const finding = {
    RuleID: "generic",
    StartLine: 1,
    File: "a.js",
    Match: marker,
    Secret: "REDACTED",
  };
  const report = input("gitleaks", "8.30.1", [finding]);
  const result = importScannerReport(report);
  assert.match(first(result).fingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(result).includes(marker));
  for (const raw of [
    JSON.stringify([{ ...finding, Secret: marker }]),
    marker + "{",
  ]) {
    assert.equal(parseGitleaksReport(raw), undefined);
    assert.throws(() => importScannerReport({ ...report, raw }), {
      message: "Invalid scanner report",
    });
  }
});
const mypy = (line: number, code = "assignment") => ({
  file: "a.py",
  line,
  column: 0,
  severity: "error",
  code,
  message: "type",
});
const diagnostic = input("mypy", pythonProfile.mypy.version, mypy(1));
await test("BPSCQ-7 repeat diagnostics cross verified page boundaries", () => {
  const result = importScannerReport({
    ...diagnostic,
    raw: (diagnostic.raw + "\n").repeat(5001),
  });
  assert.ok("pages" in result);
  const missing = structuredClone(result);
  missing.index.inputs = missing.index.inputs.filter(
    (row) => row.path !== "a.kt",
  );
  assert.throws(
    () => aggregateFindings({ scope, files, results: [missing] }),
    /input mismatch/,
  );
  const texts = result.pages.map((page) => JSON.stringify(page));
  assert.equal(readPages(result.index, texts, scope, files).length, 5001);
  assert.equal(
    aggregateFindings({ scope, files, results: [result] }).length,
    5001,
  );
  assert.throws(() => readPages(result.index, texts.reverse(), scope, files));
  const vulture = {
    ...input("vulture", "2.14", "a.py:1: unused function 'x' (90% confidence)"),
    audience: "internal" as const,
  };
  assert.equal(first(importScannerReport(vulture)).nativeSeverity, "90");
  assert.throws(
    () =>
      importScannerReport({ ...vulture, raw: vulture.raw.replace("90", "60") }),
    /Invalid scanner/,
  );
  const loc = { row: 1, column: 1 };
  assert.equal(
    first(
      importScannerReport(
        input("ruff", "0.17.4", [
          {
            filename: "a.py",
            code: "F401",
            location: loc,
            end_location: loc,
            message: "unused",
          },
        ]),
      ),
    ).ruleId,
    "F401",
  );
});
await test("BPSCQ-4 deltas tolerate line shifts, isolate engines and reject partial comparisons", () => {
  const other = importScannerReport(input("gitleaks", "8.30.1", []));
  const before = {
    scope,
    files,
    results: [
      other,
      importScannerReport({
        ...diagnostic,
        raw: diagnostic.raw + "\n" + JSON.stringify(mypy(1, "old")),
      }),
    ],
  };
  const next = { ...scope, jobId: "next", commitSha: "b".repeat(40) };
  const after = {
    scope: next,
    files: { ...files, "a.py": "\nx" },
    results: [
      importScannerReport({
        ...diagnostic,
        scope: next,
        raw: [mypy(2), mypy(2, "fresh")]
          .map((x) => JSON.stringify(x))
          .join("\n"),
      }),
      importScannerReport({ ...input("gitleaks", "8.30.1", []), scope: next }),
    ],
  };
  const delta = compareRuns(before, after);
  assert.deepEqual(
    [delta.new[0].ruleId, delta.fixed[0].ruleId, delta.unchanged[0].ruleId],
    ["fresh", "old", "assignment"],
  );
  assert.deepEqual(
    aggregateFindings(before),
    aggregateFindings({ ...before, results: [...before.results].reverse() }),
  );
  assert.throws(() =>
    compareRuns(before, { ...after, scope: { ...next, tenantId: "other" } }),
  );
  assert.throws(() =>
    compareRuns(before, { ...after, results: after.results.slice(1) }),
  );
  assert.throws(() =>
    aggregateFindings({
      ...before,
      results: [{ ...other, status: "incomplete" }],
    }),
  );
});
await test("BPSCQ-10 preflight rejects arbitrary engines and unsafe timeouts, verifies executable pins", async () => {
  const request = { scope, files: { "a.py": "pass" } };
  await assert.rejects(
    runApprovedScanners(request, [
      { engine: "sh" as never, executable: process.execPath },
    ]),
    denied,
  );
  await assert.rejects(
    runApprovedScanners({ ...request, timeoutMs: 0 }, [{ engine: "eslint" }]),
    /Invalid scan plan/,
  );
  const [failed] = await runApprovedScanners(request, [
    { engine: "ruff", executable: process.execPath },
  ]);
  if (process.platform !== "linux") {
    assert.equal(failed.status, "skipped");
    assert.ok("reason" in failed && failed.reason === "unsupported-platform");
    return;
  }
  assert.equal(failed.status, "failed");
  assert.ok("reason" in failed && failed.reason === "engine-version-mismatch");
  const [lint] = await runApprovedScanners(
    { scope, files: { "a.js": "const unused = 1;" } },
    [{ engine: "eslint" }],
  );
  assert.equal(first(lint).ruleId.includes("unused"), true);
});
await test("Unregistered report shapes and oversized snapshots cannot reach parsing", () => {
  const jscpd = input(
    "jscpd" as never,
    "5.4.3",
    sarif("jscpd", "5.4.3", "a.js"),
  );
  assert.throws(
    () => importScannerReport({ ...jscpd, audience: "internal" }),
    /Invalid scanner/,
  );
  assert.throws(
    () =>
      importScannerReport({
        ...diagnostic,
        files: { "a.py": " ".repeat(1048577) },
      }),
    /Invalid scanner/,
  );
  assert.throws(
    () =>
      importScannerReport({
        ...input("vulture", "2.14", "a:1: ".repeat(10000)),
        audience: "internal",
      }),
    /Invalid scanner/,
  );
});

await test("Python profile preserves the strict and confidence settings", () => {
  assert.equal(pythonProfile.mypy.strict, true);
  assert.equal(pythonProfile.vulture.minConfidence, 80);
});
await test("Customer mode refuses restricted installs before any download", async () => {
  const dir = await mkdtemp(join(tmpdir(), "policy-"));
  try {
    execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, "../src/quality-scan-cli.js"),
        "install",
        "--dir",
        dir,
        "--scanners",
        "checkstyle,shellcheck,hadolint,tflint",
      ],
      {
        env: { GITHUB_ACTIONS: "true", GITHUB_REPOSITORY_OWNER: "pamirascent" },
        timeout: 5000,
      },
    );
    const result: unknown = JSON.parse(
      readFileSync(join(dir, "install.json"), "utf8"),
    );
    assert.deepEqual(result, {
      tools: {},
      errors: {
        checkstyle: legalDenial,
        shellcheck: legalDenial,
        hadolint: legalDenial,
        tflint: legalDenial,
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("Input inventory comparisons reject omitted paths and ignore ordering", () => {
  const run = { scope, files, results: [importScannerReport(diagnostic)] };
  const narrowed = { ...run, files: { "a.py": "x" } };
  assert.throws(() => compareRuns(run, narrowed), /Incomparable/);
  assert.throws(
    () => compareRuns(run, { ...run, inputsByEngine: { mypy: ["a.py"] } }),
    /Incomparable/,
  );
  assert.equal(
    compareRuns(run, {
      ...run,
      inputsByEngine: { mypy: Object.keys(files).reverse() },
    }).unchanged.length,
    1,
  );
});

await test("Workflow command entry is explicit and rejects unsupported operations", async () => {
  const { scanCommand } = await import("../src/quality-scan-cli.js");
  assert.equal(await scanCommand("internal", ["unknown"]), 2);
});
