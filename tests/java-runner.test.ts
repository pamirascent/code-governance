// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Verifies Java runner policy, launcher checks and tree integrity against synthetic repositories and binary fixtures.
import { systemGit } from "../src/system-git.js";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeSyntheticOsvZip } from "./osv-fixtures.js";
import { runAdapter } from "../src/scanner-adapter.js";
import {
  createCheckstyleAdapter,
  createPmdAdapter,
  runPmdScan,
} from "../src/java-adapters.js";
import { resolveJava } from "../src/java-runtime.js";
import {
  detectApplicability,
  normaliseSeverity,
  type EngineId,
} from "../src/quality-scan.js";
import { detectLanguages } from "../src/language-detection.js";
import { runEngines } from "../src/quality-scan-run.js";
import {
  checkstylePin,
  pmdPin,
  releaseAssets,
  releaseTrees,
  spotbugsPin,
} from "../src/scanner-pins.js";
import {
  installZipTree,
  treeDigest,
  treeMatches,
} from "../src/tree-install.js";
import { javaFixture } from "./java-fixture.js";
import { legalDenial } from "../src/scanner-policy.js";
const {
  linux,
  scope,
  dir,
  sha,
  sample,
  sampleFiles,
  fakeJava,
  jarText,
  jar,
  pmdDirectory,
  ran,
  reset,
} = await javaFixture();
const gitRepo = async (files: Record<string, string>) => {
  const repo = await mkdtemp(join(tmpdir(), "java-repo-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
  git("init", "-q");
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(repo, name, ".."), { recursive: true });
    await writeFile(join(repo, name), content);
  }
  git("add", ".");
  git(
    "-c",
    "user.email=t@example.com",
    "-c",
    "user.name=t",
    "commit",
    "-q",
    "-m",
    "x",
  );
  return repo;
};
const runAll = (repo: string, tools: Record<string, string> = {}) =>
  runEngines({
    repo,
    scope,
    audience: "internal",
    selected: ["pmd", "checkstyle", "spotbugs"] satisfies EngineId[],
    tools,
    installErrors: {},
    gitExecutable: systemGit(process.platform),
    rulesDirectory: repo,
  });

await test(
  "PMD: the installed tree must match the pin before it runs (end to end through runEngines)",
  linux,
  async () => {
    await reset();
    const repo = await gitRepo({ "src/Sample.java": sample });
    try {
      const results = await runEngines({
        repo,
        scope,
        audience: "internal",
        selected: ["pmd", "checkstyle"],
        tools: { java: fakeJava.path, pmd: pmdDirectory, checkstyle: jar },
        installErrors: {},
        gitExecutable: systemGit(process.platform),
        rulesDirectory: repo,
      });
      const byEngine = new Map(results.map((r) => [r.engine, r]));
      // Neither a missing PMD tree nor a jar with another digest can pass.
      assert.equal(byEngine.get("pmd")?.status, "failed");
      assert.equal(byEngine.get("checkstyle")?.status, "failed");
      assert.equal(await ran(), false);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  },
);

await test("severity mapping: PMD and Checkstyle labels map to the gate scale and unknown labels fail closed", () => {
  for (const engine of ["pmd", "checkstyle"] as const) {
    assert.equal(normaliseSeverity(engine, "error"), "medium", engine);
    assert.equal(normaliseSeverity(engine, "warning"), "low", engine);
    assert.equal(normaliseSeverity(engine, "WARNING"), "low", engine);
    assert.equal(normaliseSeverity(engine, "fatal"), "high", engine);
    assert.equal(normaliseSeverity(engine, ""), "high", engine);
  }
  assert.equal(normaliseSeverity("pmd", "note"), "info");
  assert.equal(normaliseSeverity("checkstyle", "info"), "info");
});

await test("pins: release assets agree with the engine pins and versions", () => {
  assert.equal(releaseAssets.checkstyle.binarySha256, checkstylePin.sha256);
  assert.equal(releaseAssets.checkstyle.assetSha256, checkstylePin.sha256);
  assert.ok(releaseAssets.checkstyle.url.includes(`-${checkstylePin.version}`));
  assert.equal(releaseTrees.pmd.treeSha256, pmdPin.treeSha256);
  assert.ok(releaseTrees.pmd.url.includes(pmdPin.version));
  assert.equal(releaseTrees.pmd.member, `pmd-bin-${pmdPin.version}`);
  for (const value of [
    checkstylePin.sha256,
    pmdPin.treeSha256,
    releaseTrees.pmd.assetSha256,
  ])
    assert.match(value, /^[a-f0-9]{64}$/);
  assert.ok(releaseTrees.pmd.url.startsWith("https://"));
});

await test("tree digest: any changed, added or non-regular entry breaks the pin", async () => {
  const tree = join(dir, "tree");
  await mkdir(join(tree, "lib"), { recursive: true });
  await writeFile(join(tree, "lib/a.jar"), "a");
  await writeFile(join(tree, "LICENSE"), "l");
  const digest = await treeDigest(tree);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(await treeMatches(tree, digest), true);
  await writeFile(join(tree, "lib/a.jar"), "tampered");
  assert.equal(await treeMatches(tree, digest), false);
  await writeFile(join(tree, "lib/a.jar"), "a");
  assert.equal(await treeMatches(tree, digest), true);
  await writeFile(join(tree, "lib/extra.jar"), "x");
  assert.equal(await treeMatches(tree, digest), false);
  await rm(join(tree, "lib/extra.jar"));
  await symlink("/etc/passwd", join(tree, "lib/link.jar"));
  assert.equal(await treeMatches(tree, digest), false);
  assert.equal(await treeMatches(join(dir, "missing"), digest), false);
});

await test("tree install: a zip whose tree differs from the pin is refused and nothing is left behind", async () => {
  const bytes = makeSyntheticOsvZip([
    { name: "top/lib/a.jar", data: Buffer.from("a") },
    { name: "top/LICENSE", data: Buffer.from("l") },
  ]);
  const reference = join(dir, "reference");
  await mkdir(join(reference, "lib"), { recursive: true });
  await writeFile(join(reference, "lib/a.jar"), "a");
  await writeFile(join(reference, "LICENSE"), "l");
  const good = await treeDigest(reference);
  const target = join(dir, "engines", "pmd");
  await assert.rejects(
    installZipTree({ bytes, member: "top", treeSha256: sha("wrong"), target }),
    /tree sha256 mismatch/,
  );
  await assert.rejects(access(target));
  await installZipTree({ bytes, member: "top", treeSha256: good, target });
  assert.equal(await treeMatches(target, good), true);
});

await test("no Java files: the Java engines are not applicable, skipped, and never need a JDK", async () => {
  assert.equal(
    detectApplicability(["src/a.ts", "README.md"]).pmd.applicable,
    false,
  );
  const java = detectApplicability(["app/Main.java"]);
  for (const id of ["pmd", "checkstyle", "spotbugs"] as const) {
    assert.equal(java[id].applicable, true, id);
    assert.equal(detectApplicability(["src/a.ts"])[id].applicable, false, id);
  }
  const repo = await gitRepo({ "src/a.ts": "export const a = 1;\n" });
  try {
    const results = (await runAll(repo)).filter((r) =>
      ["pmd", "checkstyle", "spotbugs"].includes(r.engine),
    );
    assert.equal(results.length, 3);
    for (const r of results) {
      assert.equal(r.status, "skipped", r.engine);
      assert.equal(r.skipKind, "not-applicable", r.engine);
      assert.equal(r.reason, "no Java files", r.engine);
    }
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

await test("Java files without the engines installed fail, never pass; SpotBugs is skipped with its reason", async () => {
  const repo = await gitRepo({ "src/Sample.java": sample });
  try {
    const customer = await runEngines({
      repo,
      scope,
      selected: ["spotbugs", "checkstyle"],
      tools: {},
      installErrors: {},
      gitExecutable: systemGit(process.platform),
      rulesDirectory: repo,
    });
    for (const engine of ["spotbugs", "checkstyle"]) {
      const result = customer.find((r) => r.engine === engine);
      assert.equal(result?.status, "failed");
      assert.equal(result.reason, legalDenial);
    }
    const byEngine = new Map((await runAll(repo)).map((r) => [r.engine, r]));
    assert.equal(byEngine.get("pmd")?.status, "failed");
    assert.equal(byEngine.get("checkstyle")?.status, "failed");
    const spotbugs = byEngine.get("spotbugs");
    assert.ok(spotbugs);
    assert.equal(spotbugs.status, "skipped");
    assert.equal(spotbugs.skipKind, "unavailable");
    assert.match(spotbugs.reason ?? "", /^requires compiled classes/);
    assert.equal(spotbugs.reason, spotbugsPin.skipReason);
    assert.equal(spotbugs.version, spotbugsPin.version);
    assert.deepEqual(spotbugs.findings, []);
    assert.equal(spotbugs.envelope, undefined);
    assert.notEqual(spotbugs.status, "completed");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

await test("Java is covered by PMD and Checkstyle in language detection", () => {
  const java = detectLanguages(["app/Main.java"]).find(
    (l) => l.language === "Java",
  );
  assert.ok(java);
  assert.equal(java.status, "covered");
  assert.deepEqual(java.engines, ["pmd", "checkstyle"]);
});

await test("JDK launcher: explicit path wins, JAVA_HOME is used, and a missing JDK is an error", async () => {
  const home = join(dir, "jdk");
  await mkdir(join(home, "bin"), { recursive: true });
  await writeFile(join(home, "bin/java"), "");
  assert.deepEqual(resolveJava(undefined, { JAVA_HOME: home }), {
    java: join(home, "bin/java"),
  });
  assert.deepEqual(resolveJava(fakeJava.path, { JAVA_HOME: home }), {
    java: fakeJava.path,
  });
  for (const [explicit, env] of [
    [undefined, {}],
    [undefined, { JAVA_HOME: join(dir, "nowhere") }],
    ["relative/java", {}],
  ] as const) {
    const resolved = resolveJava(explicit, env);
    assert.equal(resolved.java, undefined);
    assert.match(resolved.error ?? "", /Java/);
  }
});

await test("a runtime launcher is held to the same executable rules as the engine", async () => {
  const adapter = createCheckstyleAdapter("/bin/sh", jar, sha(jarText));
  await assert.rejects(
    runAdapter(adapter, { scope, files: sampleFiles }),
    /Invalid adapter/,
  );
  const relative = createPmdAdapter("java", pmdDirectory, "x");
  await assert.rejects(
    runAdapter(relative, { scope, files: sampleFiles }),
    /Invalid adapter/,
  );
  await assert.rejects(
    runPmdScan({
      java: "java",
      pmdDirectory,
      versionOutput: "x",
      scope,
      files: sampleFiles,
    }),
    /Invalid adapter/,
  );
});

await rm(dir, { recursive: true, force: true }).catch(() => undefined);
