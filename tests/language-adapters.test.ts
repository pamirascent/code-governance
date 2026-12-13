/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: Offline language fixtures and customer admission.
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanLanguage, type LanguageScan } from "../src/language-adapters.js";
import { customerEngineAllowed, legalDenial } from "../src/scanner-policy.js";
import { osvPin } from "../src/scanner-pins.js";
import { validateEnvelope } from "../src/adapter-envelope.js";

const scope = {
  tenantId: "tenant",
  projectId: "project",
  repository: "org/project",
  commitSha: "a".repeat(40),
  sourceId: "snapshot",
  jobId: "job",
  attemptId: "one",
};
const path = "packages.cdx.json";
const dependencies = {
  engine: "osv" as const,
  version: osvPin.version,
  commitSha: scope.commitSha,
  path,
  json: JSON.stringify({
    results: [
      {
        source: { path },
        packages: [
          {
            package: { name: "example", version: "1", ecosystem: "Go" },
            vulnerabilities: [{ id: "CVE-2024-1234" }],
          },
        ],
      },
    ],
  }),
};
const branches = "if a > 1 { return a }\n".repeat(10);
const cBranches = "if (a > 1) { return a; }\n".repeat(10);
const fixtures = [
  [
    "go",
    "go",
    "package p\nfunc sum(a int) int {\n" + branches + "return 1\n}\n",
  ],
  [
    "rust",
    "rs",
    "fn sum(a:i32)->i32 {" +
      branches.replaceAll("return a", "return a;") +
      "1 }",
  ],
  ["csharp", "cs", "class X { int Sum(int a){" + cBranches + "return 1;} }"],
  ["swift", "swift", "func sum(a:Int)->Int {\n" + branches + "return 1\n}"],
  ["dart", "dart", "int sum(int a){" + cBranches + "return 1;}"],
] as const;
for (const [language, ext, source] of fixtures) {
  await test(
    language + " emits bounded complexity, duplication and dependency evidence",
    () => {
      const files = {
        [path]: "{}",
        ["a." + ext]: source,
        ["b." + ext]: source,
      };
      const request = { scope, files, language, dependencies };
      const result = scanLanguage(request);
      assert.deepEqual(result, scanLanguage(request));
      assert.equal(result.status, "completed");
      assert.ok(validateEnvelope(result, scope).ok);
      assert.ok("findings" in result);
      assert.deepEqual(
        result.findings.map((f) => f.ruleId),
        ["complexity", "complexity", "duplication", "CVE-2024-1234"],
      );
      assert.equal(
        scanLanguage({
          ...request,
          dependencies: { ...dependencies, json: "{}" },
        }).status,
        "failed",
      );
      assert.equal(
        scanLanguage({ ...request, files: { ...files, ["a." + ext]: "} } }" } })
          .status,
        "failed",
      );
    },
  );
}
await test("restricted and unknown scanners never enter customer scans", () => {
  for (const engine of [
    "semgrep",
    "spotbugs",
    "shellcheck",
    "checkstyle",
    "unknown",
    "constructor",
  ]) {
    assert.equal(customerEngineAllowed(engine), false);
    assert.throws(
      () =>
        scanLanguage({
          scope,
          files: {},
          language: "go",
          dependencies: {
            ...dependencies,
            engine: engine as LanguageScan["dependencies"]["engine"],
          },
        }),
      new RegExp(legalDenial),
    );
  }
});
await test("OSV accepts empty and workspace-prefixed evidence while rejecting unrelated artifacts", () => {
  const scan = (json: string) =>
    scanLanguage({
      scope,
      language: "go",
      files: {
        [path]: "{}",
        "simple.go": "package simple\nfunc value() int { return 1 }\n",
      },
      dependencies: { ...dependencies, json },
    });
  const empty = scan('{"results":[]}');
  assert.equal(empty.status, "completed");
  assert.ok("findings" in empty);
  assert.deepEqual(empty.findings, []);
  for (const prefix of ["/workspace/", "workspace\\\\"]) {
    const scoped = scan(dependencies.json.replace(path, prefix + path));
    assert.equal(scoped.status, "completed");
    assert.ok("findings" in scoped);
    assert.equal(scoped.findings[0].path, path);
    assert.equal(scoped.findings[0].ruleId, "CVE-2024-1234");
  }
  assert.equal(
    scan(dependencies.json.replace(path, "other.cdx.json")).status,
    "failed",
  );
  assert.equal(scan('{"results":[{}]}').status, "failed");
});
