// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Given changed code, require classified tests, scenario links and test-first history.
import assert from "node:assert/strict";
import { test } from "node:test";
import { governance } from "../guardrails/governance.js";
import { proofErrors } from "../guardrails/test-first.js";

/** @param {Record<string,string>} files */
function violations(files) {
  const paths = Object.keys(files);
  return governance(
    { paths, tracked: paths, read: (p) => files[p] ?? "" },
    {},
  ).map((f) => f.rule);
}
const header =
  [
    "// Test classification: unit",
    "// Review status: Not Reviewed",
    "// Evidence: synthetic",
    "// Scope: checks checkout.",
  ].join("\n") + "\n";
const brand = ["Release", "Ready"].join("");
for (const [rule, bad, good] of [
  [
    "retired-brand-literal",
    "const a='https://" + brand.toLowerCase() + ".io'",
    "const a='BuildProveShip'",
  ],
  ["retired-brand-literal", "const a=`" + brand + "-${id}`", "// " + brand],
  ["official-sdk", "spawnSync('aws',args)", "client.send(command)"],
  [
    "official-sdk",
    "fetch('https://api.github.com/repos')",
    "octokit.rest.repos.get(opts)",
  ],
  [
    "official-sdk",
    "params.set('code_verifier',v)",
    "client.authorizationCodeGrant(opts)",
  ],
  [
    "official-sdk",
    "function parseCsv(s){return s.split(',')}",
    "const parseCsv = csv.parse",
  ],
  ["official-sdk", "crypto.createCipheriv(a,b,c)", "jose.compactDecrypt(a,b)"],
  ["official-sdk", "atob(token.split('.')[1])", "verifier.verify(token)"],
  [
    "official-sdk",
    "Object.keys(x).sort().join(',') === 'a,b'",
    "schema.parse(x)",
  ],
  [
    "official-sdk",
    "window.addEventListener('hashchange', cb)",
    "router.listen(cb)",
  ],
]) {
  test(`Given ${bad} when scanned then flag ${rule} and allow supported calls`, () => {
    assert.deepEqual(violations({ "src/app.ts": bad ?? "" }), [rule]);
    assert.deepEqual(violations({ "src/app.ts": good ?? "" }), []);
  });
}
test("requires a complete header but ignores test helpers", () => {
  for (const bad of [
    "",
    header.replace("unit", "other"),
    header.replace("Not Reviewed", "Reviewed"),
    header.replace("synthetic", "unknown"),
    header.replace("checks checkout.", ""),
  ]) {
    assert.deepEqual(violations({ "file.test.ts": bad + "test('a',fn)" }), [
      "classified-test",
    ]);
  }
  assert.deepEqual(
    violations({
      "file.test.ts": header + "test('a',fn)",
      "tests/helpers.ts": "export {}",
    }),
    [],
  );
});
test("links executable scenarios and acceptance titles in both directions", () => {
  const scenario =
    "Scenario: [PAY-1] pay\n Given cash\n When paying\n Then paid";
  const title = header + "test('[PAY-1] pays',fn)";
  const files = { "pay.feature": scenario, "pay.acceptance.test.ts": title };
  for (const path of [
    "pay.acceptance.test.ts",
    "acceptance/pay.ts",
    "src/acceptance/pay.ts",
    "src/pay.acceptance.spec.tsx",
  ]) {
    assert.deepEqual(
      violations({ "pay.feature": scenario, [path]: title }),
      [],
    );
    assert.deepEqual(
      violations({
        "pay.feature": scenario,
        [path]: title.slice(header.length),
      }),
      ["classified-test"],
    );
    assert.ok(
      violations({ [path]: header + "it('no ID',fn)" }).includes(
        "scenario-case",
      ),
    );
  }
  for (const bad of [
    scenario.replace("When", "Then"),
    scenario.replace("PAY-1", "PAY-2"),
    scenario.replace("[PAY-1]", ""),
  ]) {
    assert.ok(
      violations({ ...files, "pay.feature": bad }).includes("scenario-case"),
    );
  }
  assert.ok(
    violations({
      ...files,
      "pay.acceptance.test.ts": header + "test('pays',fn)",
    }).includes("scenario-case"),
  );
});
test("requires a named red test commit before implementation", () => {
  const sha = "a".repeat(40);
  const body = "Red run: " + sha + " node --test file.test.ts";
  const red = { sha, paths: ["file.test.ts"] };
  const green = { sha: "b".repeat(40), paths: ["src/app.ts"] };
  assert.deepEqual(proofErrors([red, green], body), []);
  assert.deepEqual(
    proofErrors([{ sha, paths: ["acceptance/pay.ts"] }, green], body),
    [],
  );
  assert.ok(
    proofErrors([{ sha, paths: ["acceptance/README.md"] }, green], body).length,
  );
  assert.deepEqual(proofErrors([green], "").length > 0, true);
  assert.ok(proofErrors([green, red], body).length);
  assert.ok(proofErrors([red, green], "Red run: " + sha).length);
  assert.ok(proofErrors([red, green], body.replace(sha, green.sha)).length);
  assert.deepEqual(proofErrors([{ sha, paths: ["README.md"] }], ""), []);
});
