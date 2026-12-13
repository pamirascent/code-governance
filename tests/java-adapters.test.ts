/*
Test classification: integration
Review status: Not Reviewed
Evidence: synthetic
Scope: Verifies PMD and Checkstyle parsers and adapter contracts with a synthetic Java launcher.
*/
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { test } from "node:test";
import { javaFixture } from "./java-fixture.js";
import { runAdapter } from "../src/scanner-adapter.js";
import {
  createCheckstyleAdapter,
  createPmdAdapter,
  parseCheckstyleXml,
  parsePmdSarif,
  runCheckstyleScan,
} from "../src/java-adapters.js";
import { jvmFlags } from "../src/java-runtime.js";
import { checkstylePin, pmdPin } from "../src/scanner-pins.js";
const {
  linux,
  scope,
  dir,
  argsFile,
  sha,
  sampleFiles,
  fakeJava,
  jarText,
  jar,
  pmdDirectory,
  pmdVersionLine,
  configure,
  ran,
  reset,
} = await javaFixture();
const xml = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<checkstyle version="${checkstylePin.version}">\n${body}</checkstyle>\n`;
const checkstyleReport = xml(
  `<file name="@CWD@/./src/main/java/app/Sample.java">\n` +
    `<error line="4" column="14" severity="warning" message="Method name &apos;Unused&apos; must match pattern &quot;^[a-z]\\w*$&quot; &amp; more" source="com.puppycrawl.tools.checkstyle.checks.naming.MethodNameCheck"/>\n` +
    `<error line="1" severity="error" message="Missing package-info.java" source="com.puppycrawl.tools.checkstyle.checks.javadoc.JavadocPackageCheck"/>\n` +
    `</file>\n<file name="@CWD@/src/Clean.java">\n</file>\n`,
);
const checkstyleScan = (files: Record<string, string> = sampleFiles) =>
  runAdapter(createCheckstyleAdapter(fakeJava.path, jar, sha(jarText)), {
    scope,
    files,
  });

await test(
  "Checkstyle: a known violation becomes a finding with its native severity and a relative path",
  linux,
  async () => {
    await configure({
      version: `Checkstyle version: ${checkstylePin.version}`,
      out: checkstyleReport,
    });
    const envelope = await checkstyleScan();
    assert.equal(envelope.status, "completed");
    assert.equal(envelope.engine.id, "checkstyle");
    assert.deepEqual(
      envelope.findings.map((f) => [f.ruleId, f.nativeSeverity, f.path]),
      [
        ["JavadocPackageCheck", "error", "src/main/java/app/Sample.java"],
        ["MethodNameCheck", "warning", "src/main/java/app/Sample.java"],
      ],
    );
    assert.equal(envelope.findings[1]?.range.startLine, 4);
    assert.equal(envelope.findings[1]?.range.startColumn, 14);
    assert.equal(envelope.findings[0]?.range.startColumn, 1);
    assert.match(
      envelope.findings[1]?.message ?? "",
      /^Method name 'Unused' must match pattern "\^\[a-z\]\\w\*\$" & more$/,
    );
    assert.match(
      envelope.findings[0]?.fingerprint ?? "",
      /^sha256:[a-f0-9]{64}$/,
    );
  },
);

await test(
  "Checkstyle runs source-only: fixed Google-checks arguments on the verified jar, nothing from the caller",
  linux,
  async () => {
    await configure({
      version: `Checkstyle version: ${checkstylePin.version}`,
      out: xml(""),
    });
    const envelope = await checkstyleScan();
    assert.equal(envelope.status, "completed");
    assert.deepEqual(envelope.findings, []);
    const seen = JSON.parse(
      await (await import("node:fs/promises")).readFile(argsFile, "utf8"),
    ) as { args: string[]; cwd: string; jarSha: string };
    const adapter = createCheckstyleAdapter(fakeJava.path, jar);
    assert.deepEqual(seen.args.slice(0, jvmFlags.length), [...jvmFlags]);
    assert.equal(seen.args[jvmFlags.length], "-jar");
    // The jar that runs is the private copy of the bytes that were hashed.
    assert.notEqual(seen.args[jvmFlags.length + 1], jar);
    assert.equal(seen.jarSha, sha(jarText));
    assert.deepEqual(seen.args.slice(jvmFlags.length + 2), [
      "-c",
      "/google_checks.xml",
      "-f",
      "xml",
      ".",
    ]);
    assert.deepEqual(seen.args.slice(jvmFlags.length + 2), [
      ...adapter.fixedArgs,
    ]);
    assert.ok(seen.cwd.endsWith("/source"));
  },
);

await test(
  "Checkstyle: a jar that does not match the sha256 pin is refused before java runs",
  linux,
  async () => {
    await reset();
    await configure({ version: "x", out: xml("") });
    const envelope = await runAdapter(
      createCheckstyleAdapter(fakeJava.path, jar, sha("another jar")),
      { scope, files: sampleFiles },
    );
    assert.equal(envelope.status, "failed");
    assert.equal(envelope.reason, "engine-version-mismatch");
    assert.equal(await ran(), false);
    // The public runner uses the real pin, which the fake jar cannot satisfy.
    const real = await runCheckstyleScan({
      java: fakeJava.path,
      jar,
      scope,
      files: sampleFiles,
    });
    assert.equal(real.status, "failed");
    assert.equal(real.reason, "engine-version-mismatch");
    assert.equal(await ran(), false);
  },
);

await test(
  "Checkstyle: a different engine version, a crash and unusable output are failures, never clean",
  linux,
  async () => {
    await configure({ version: "Checkstyle version: 0.0.1", out: xml("") });
    assert.equal((await checkstyleScan()).reason, "engine-version-mismatch");
    const good = `Checkstyle version: ${checkstylePin.version}`;
    await configure({ version: good, out: "", code: 255 });
    const crashed = await checkstyleScan();
    assert.equal(crashed.status, "failed");
    assert.equal(crashed.reason, "engine-error");
    await configure({ version: good, out: "Starting audit...\nnot xml" });
    const garbage = await checkstyleScan();
    assert.equal(garbage.status, "failed");
    assert.equal(garbage.reason, "invalid-output");
  },
);

await test("Checkstyle parser refuses a report that drops or hides violations", () => {
  const broken = xml(
    `<file name="a/A.java">\n<error line="1" severity="warning" message="m" source="x.YCheck"/>\n<error broken>\n</file>\n`,
  );
  assert.throws(() => parseCheckstyleXml(broken), /unrecognised/);
  assert.throws(
    () => parseCheckstyleXml('<!DOCTYPE x [<!ENTITY a "b">]><checkstyle/>'),
    /not a Checkstyle report/,
  );
  assert.throws(() => parseCheckstyleXml("plain text"), /not a Checkstyle/);
  // Progress text before the XML is tolerated; the report itself is not.
  const tolerated = parseCheckstyleXml(
    `Starting audit...\n${xml('<file name="a/A.java">\n<error line="2" column="3" severity="info" message="m" source="x.YCheck"/>\n</file>\n')}`,
  );
  assert.equal(tolerated.findings.length, 1);
  assert.equal(tolerated.partial, undefined);
  // An unknown severity or a path outside the workspace marks the run incomplete.
  const odd = parseCheckstyleXml(
    xml(
      `<file name="a/A.java">\n<error line="2" severity="fatal" message="m" source="x.YCheck"/>\n</file>\n<file name="../../etc/passwd">\n</file>\n`,
    ),
  );
  assert.equal(odd.findings.length, 0);
  assert.equal(odd.partial, "invalid-output");
});

const sarif = (results: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "PMD",
            version: pmdPin.version,
            rules: [
              {
                id: "UnusedLocalVariable",
                defaultConfiguration: { level: "note" },
              },
              {
                id: "EmptyCatchBlock",
                defaultConfiguration: { level: "warning" },
              },
            ],
          },
        },
        results,
        ...extra,
      },
    ],
  });
const result = (
  ruleId: string,
  uri: string,
  startLine: number,
  extra: Record<string, unknown> = {},
) => ({
  ruleId,
  message: { text: `${ruleId} violated` },
  locations: [
    {
      physicalLocation: {
        artifactLocation: { uri },
        region: {
          startLine,
          startColumn: 9,
          endLine: startLine,
          endColumn: 20,
        },
      },
    },
  ],
  ...extra,
});
const pmdScan = (versionOutput = pmdVersionLine) =>
  runAdapter(createPmdAdapter(fakeJava.path, pmdDirectory, versionOutput), {
    scope,
    files: sampleFiles,
  });

await test(
  "PMD: known violations become findings; level comes from the result, else the rule, else SARIF default",
  linux,
  async () => {
    await configure({
      version: pmdVersionLine,
      out: sarif([
        result("UnusedLocalVariable", "src/main/java/app/Sample.java", 5, {
          ruleIndex: 0,
        }),
        result(
          "EmptyCatchBlock",
          "file://@CWD@/src/main/java/app/Sample.java",
          8,
          {
            ruleIndex: 1,
            level: "error",
          },
        ),
        result(
          "UncommentedEmptyMethodBody",
          "@CWD@/src/main/java/app/Sample.java",
          4,
        ),
      ]),
    });
    const envelope = await pmdScan();
    assert.equal(envelope.status, "completed");
    assert.equal(envelope.engine.id, "pmd");
    assert.deepEqual(
      envelope.findings.map((f) => [
        f.ruleId,
        f.nativeSeverity,
        f.path,
        f.range.startLine,
      ]),
      [
        [
          "UncommentedEmptyMethodBody",
          "warning",
          "src/main/java/app/Sample.java",
          4,
        ],
        ["UnusedLocalVariable", "note", "src/main/java/app/Sample.java", 5],
        ["EmptyCatchBlock", "error", "src/main/java/app/Sample.java", 8],
      ],
    );
  },
);

await test(
  "PMD runs source-only with the quickstart ruleset on the pinned distribution classpath",
  linux,
  async () => {
    await configure({ version: pmdVersionLine, out: sarif([]) });
    const envelope = await pmdScan();
    assert.equal(envelope.status, "completed");
    assert.deepEqual(envelope.findings, []);
    const seen = JSON.parse(
      await (await import("node:fs/promises")).readFile(argsFile, "utf8"),
    ) as { args: string[] };
    const adapter = createPmdAdapter(fakeJava.path, pmdDirectory, "x");
    assert.deepEqual(seen.args.slice(0, jvmFlags.length), [...jvmFlags]);
    assert.deepEqual(seen.args.slice(jvmFlags.length, jvmFlags.length + 3), [
      "-cp",
      `${pmdDirectory}/lib/*`,
      "net.sourceforge.pmd.cli.PmdCli",
    ]);
    assert.deepEqual(seen.args.slice(jvmFlags.length + 3), [
      ...adapter.fixedArgs,
    ]);
    assert.ok(adapter.fixedArgs.includes("rulesets/java/quickstart.xml"));
    assert.ok(adapter.fixedArgs.includes("--no-cache"));
    assert.ok(adapter.fixedArgs.includes("--no-fail-on-violation"));
  },
);

await test(
  "PMD: version drift, processing errors and unusable output are never clean",
  linux,
  async () => {
    await configure({ version: "PMD 1.0.0", out: sarif([]) });
    assert.equal((await pmdScan()).reason, "engine-version-mismatch");

    await configure({
      version: pmdVersionLine,
      out: sarif(
        [result("EmptyCatchBlock", "src/main/java/app/Sample.java", 8)],
        {
          invocations: [
            {
              executionSuccessful: true,
              toolExecutionNotifications: [
                {
                  level: "error",
                  message: { text: "Cannot parse Broken.java" },
                },
              ],
            },
          ],
        },
      ),
    });
    const noted = await pmdScan();
    assert.equal(noted.status, "incomplete");
    assert.equal(noted.reason, "parse-failure");
    assert.equal(noted.findings.length, 1);

    await configure({
      version: pmdVersionLine,
      out: sarif([
        result("EmptyCatchBlock", "src/main/java/app/Sample.java", 8),
        { ruleId: "X", message: "not an object" },
        result("EmptyCatchBlock", "../outside/Escape.java", 1),
        result("EmptyCatchBlock", "src/main/java/app/Sample.java", 9, {
          level: "fatal",
        }),
      ]),
    });
    const partial = await pmdScan();
    assert.equal(partial.status, "incomplete");
    assert.equal(partial.reason, "invalid-output");
    assert.equal(partial.findings.length, 1);

    await configure({ version: pmdVersionLine, out: "Not SARIF" });
    assert.equal((await pmdScan()).reason, "invalid-output");
    await configure({ version: pmdVersionLine, out: "", code: 5 });
    const recoverable = await pmdScan();
    assert.equal(recoverable.status, "failed");
    assert.equal(recoverable.reason, "engine-error");
  },
);

await test("PMD parser: a SARIF report needs exactly one run with results", () => {
  assert.throws(() => parsePmdSarif('{"runs":[]}'), /not a PMD SARIF/);
  assert.throws(() => parsePmdSarif("[]"), /not a PMD SARIF/);
  assert.deepEqual(parsePmdSarif(sarif([])).findings, []);
});

await rm(dir, { recursive: true, force: true }).catch(() => undefined);
