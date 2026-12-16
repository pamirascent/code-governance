// Test classification: e2e
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: scanner CLI subprocesses, pinned assets, bounded reads and result mapping with temporary repositories and fake downloads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExecutionSlot } from "../src/customer-scan.js";
import {
  buildReport,
  decide,
  renderSummary,
  type EngineResult,
} from "../src/quality-scan.js";
import {
  type BoundedFiles,
  type Downloader,
  type InstallableEngine,
  applyOmitted,
  fromSlot,
  installEngine,
  readBoundedFiles,
  scopeFromEnvironment,
  withParseFailures,
} from "../src/quality-scan-run.js";
import { systemGit } from "../src/system-git.js";
import {
  externalPins,
  osvPin,
  releaseAssets,
  detektPin,
  ktlintPin,
  swiftlintPin,
  ruffPin,
  semgrepPin,
  trivyPin,
} from "../src/scanner-pins.js";
import { semgrepVersion } from "../src/semgrep-adapter.js";
import { trivyAdapterEngine } from "../src/trivy-adapter.js";

const scope = scopeFromEnvironment({}, "a".repeat(40));

await test("install refuses an asset whose sha256 differs from the pin and writes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "qs-install-"));
  try {
    for (const id of [
      "gitleaks",
      "trivy",
      "osv",
      "jscpd",
      "ruff",
      "pmd",
      "checkstyle",
      "detekt",
      "ktlint",
      "swiftlint",
    ] as const) {
      await assert.rejects(
        installEngine(id, join(dir, id), () =>
          Promise.resolve(new TextEncoder().encode("tampered")),
        ),
        /asset sha256 mismatch/,
      );
      await assert.rejects(access(join(dir, id, id)));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("release assets agree with the engine pins and upstream versions", () => {
  assert.equal(
    releaseAssets.gitleaks.binarySha256,
    externalPins.gitleaks.sha256,
  );
  assert.equal(releaseAssets.jscpd.binarySha256, externalPins.jscpd.sha256);
  assert.equal(releaseAssets.osv.binarySha256, osvPin.sha256);
  assert.equal(releaseAssets.trivy.binarySha256, trivyPin.sha256);
  assert.equal(releaseAssets.ruff.binarySha256, ruffPin.sha256);
  assert.ok(releaseAssets.ruff.url.includes(`/${ruffPin.version}/`));
  assert.equal(releaseAssets.detekt.binarySha256, detektPin.sha256);
  assert.ok(releaseAssets.detekt.url.includes(`v${detektPin.version}/`));
  assert.equal(releaseAssets.ktlint.binarySha256, ktlintPin.sha256);
  assert.ok(releaseAssets.ktlint.url.includes(`/${ktlintPin.version}/`));
  assert.equal(releaseAssets.swiftlint.binarySha256, swiftlintPin.sha256);
  assert.ok(releaseAssets.swiftlint.url.includes(`/${swiftlintPin.version}/`));
  assert.equal(trivyPin.version, trivyAdapterEngine.version);
  assert.equal(semgrepPin.version, semgrepVersion);
  for (const [id, asset] of Object.entries(releaseAssets)) {
    assert.match(asset.assetSha256, /^[a-f0-9]{64}$/, id);
    assert.ok(asset.url.startsWith("https://"), id);
  }
  assert.ok(releaseAssets.gitleaks.url.includes(externalPins.gitleaks.version));
  assert.ok(releaseAssets.trivy.url.includes(trivyPin.version));
  assert.ok(releaseAssets.osv.url.includes(osvPin.version));
  assert.ok(releaseAssets.jscpd.url.includes(externalPins.jscpd.version));
});

await test("semgrep requirements are hash-locked to the pinned version and wheel", async () => {
  const text = await readFile(
    new URL("../../scanners/semgrep-requirements.txt", import.meta.url),
    "utf8",
  );
  assert.match(
    text,
    new RegExp(
      `^semgrep==${semgrepPin.version.replaceAll(".", "\\.")} \\\\`,
      "m",
    ),
  );
  assert.ok(text.includes(`--hash=sha256:${semgrepPin.wheelSha256}`));
  const blocks = text.split(/\n(?=[A-Za-z0-9_.-]+==)/);
  assert.ok(blocks.length > 10);
  for (const block of blocks)
    assert.ok(block.includes("--hash=sha256:"), block.slice(0, 40));
});

await test("bounded reading omits symlinks, non-UTF-8 files and files past the limit instead of hiding them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "qs-files-"));
  try {
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "src/a.ts"), "export const a = 1;\n");
    await writeFile(join(dir, "src/bin.ts"), Buffer.from([0xff, 0xfe, 0x41]));
    await writeFile(join(dir, "src/big.ts"), "x".repeat(1048577));
    await symlink("/etc/passwd", join(dir, "src/link.ts"));
    const read = await readBoundedFiles(
      dir,
      [
        "src/a.ts",
        "src/bin.ts",
        "src/big.ts",
        "src/link.ts",
        "README.md",
        "src/missing.ts",
      ],
      (p) => p.endsWith(".ts"),
    );
    assert.deepEqual(Object.keys(read.files), ["src/a.ts"]);
    assert.equal(read.omitted, 4);
    assert.deepEqual(read.causes, {
      "not-utf8": 1,
      "file-too-large": 1,
      "not-regular-file": 1,
      unreadable: 1,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("binary content is never handed to a text engine, even under a text name or past the size check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "qs-binary-"));
  try {
    await writeFile(join(dir, "ok.json"), '{"a":1}\n');
    await writeFile(
      join(dir, "image.json"),
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
      ]),
    );
    await writeFile(join(dir, "nul.json"), Buffer.from('{"a":\0}'));
    const read = await readBoundedFiles(
      dir,
      ["ok.json", "image.json", "nul.json"],
      () => true,
    );
    assert.deepEqual(Object.keys(read.files), ["ok.json"]);
    assert.equal(read.omitted, 2);
    assert.deepEqual(read.causes, { binary: 2 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("skipped binaries are carried onto gitleaks results and the job summary", () => {
  const slot: ExecutionSlot = {
    id: "gitleaks",
    state: "completed",
    evidence: "executed",
    coverage: "committed-text-default-rules",
    findings: [],
  };
  const withBinary = fromSlot("gitleaks", slot, undefined, scope, {
    count: 3,
    bytes: 4096,
  });
  assert.deepEqual(withBinary.skippedBinary, { count: 3, bytes: 4096 });
  assert.equal(withBinary.status, "completed");
  assert.equal(
    fromSlot("gitleaks", slot, undefined, scope, { count: 0, bytes: 0 })
      .skippedBinary,
    undefined,
  );
  const md = renderSummary({
    commitSha: "a".repeat(40),
    results: [withBinary],
    decision: decide([withBinary], { enforce: false, failOnSeverity: "high" }),
    baseline: null,
  });
  assert.match(
    md,
    /3 binary file\(s\), 4096 bytes, skipped by content and not text-scanned/,
  );
  const report = buildReport({
    commitSha: "a".repeat(40),
    repository: "o/r",
    results: [withBinary],
    decision: decide([withBinary], { enforce: false, failOnSeverity: "high" }),
  }) as { engines: { skippedBinary?: unknown }[] };
  assert.deepEqual(report.engines[0]?.skippedBinary, { count: 3, bytes: 4096 });
});

await test("omitted files turn a completed engine into incomplete, never clean", () => {
  const done: EngineResult = {
    engine: "semgrep",
    status: "completed",
    findings: [],
  };
  assert.equal(applyOmitted({ ...done }, 0).status, "completed");
  const partial = applyOmitted({ ...done }, 3);
  assert.equal(partial.status, "incomplete");
  assert.match(partial.reason ?? "", /3 file/);
  // A failure stays a failure.
  assert.equal(
    applyOmitted(
      { engine: "semgrep", status: "failed", findings: [], reason: "x" },
      3,
    ).status,
    "failed",
  );
});

await test("snapshot slots map to engine results: limited is incomplete, source errors fail", () => {
  const slot = (
    state: ExecutionSlot["state"],
    extra: Partial<ExecutionSlot> = {},
  ): ExecutionSlot => ({
    id: "gitleaks",
    state,
    evidence: state === "completed" ? "executed" : "none",
    coverage: "committed-text-default-rules",
    ...extra,
  });
  const ok = fromSlot(
    "gitleaks",
    slot("completed", { findings: [] }),
    undefined,
    scope,
  );
  assert.equal(ok.status, "completed");
  assert.equal(ok.envelope?.status, "completed");
  const limited = fromSlot(
    "gitleaks",
    slot("limited", { reason: "source-suppression-file" }),
    undefined,
    scope,
  );
  assert.equal(limited.status, "incomplete");
  assert.equal(limited.reason, "source-suppression-file");
  assert.equal(
    fromSlot("jscpd", slot("timed-out"), undefined, scope).status,
    "failed",
  );
  assert.equal(
    fromSlot("jscpd", slot("missing"), undefined, scope).status,
    "failed",
  );
  const noSource = fromSlot(
    "gitleaks",
    slot("completed", { findings: [] }),
    "source-unavailable",
    scope,
  );
  assert.equal(noSource.status, "failed");
  assert.match(noSource.reason ?? "", /source-unavailable/);
});

await test("envelope scope comes from the Actions environment and falls back safely", () => {
  const s = scopeFromEnvironment(
    {
      GITHUB_REPOSITORY: "acme/app",
      GITHUB_RUN_ID: "123",
      GITHUB_RUN_ATTEMPT: "2",
    },
    "d".repeat(40),
  );
  assert.equal(s.repository, "acme/app");
  assert.equal(s.jobId, "123");
  assert.equal(s.attemptId, "2");
  assert.equal(
    scopeFromEnvironment({ GITHUB_REPOSITORY: "bad repo!" }, "e".repeat(40))
      .repository,
    "local/repository",
  );
  assert.throws(() => scopeFromEnvironment({}, "not-a-sha"));
});

await test("omission causes are named in the incomplete reason without paths", () => {
  const done: EngineResult = {
    engine: "trivy",
    status: "completed",
    findings: [],
  };
  const partial = applyOmitted(done, 3, {
    "file-count-limit": 2,
    "not-utf8": 1,
  });
  assert.equal(partial.status, "incomplete");
  assert.match(partial.reason ?? "", /file-count-limit: 2, not-utf8: 1/);
});

await test("eslint parse failures are listed by name and cap the list", () => {
  const base: EngineResult = {
    engine: "eslint",
    status: "incomplete",
    reason: "parse-failure",
    findings: [],
  };
  const named = withParseFailures(base, {
    parseFailures: ["a.vue.js", "b.ts"],
    truncated: false,
  });
  assert.match(
    named.reason ?? "",
    /parse-failure: 2 file\(s\).*a\.vue\.js, b\.ts/,
  );
  const names = Array.from({ length: 30 }, (_, i) => `f${String(i)}.js`);
  const capped = withParseFailures(base, {
    parseFailures: names,
    truncated: true,
  });
  assert.match(capped.reason ?? "", /f19\.js, and more/);
  assert.ok(!(capped.reason ?? "").includes("f20.js"));
  assert.equal(
    withParseFailures(base, { parseFailures: [], truncated: false }),
    base,
  );
});

await test("semgrep partial parses are named with their own wording and failed runs are untouched", () => {
  const base: EngineResult = {
    engine: "semgrep",
    status: "incomplete",
    reason: "parse-failure",
    findings: [],
  };
  const named = withParseFailures(
    base,
    { parseFailures: ["src/a.ts"], truncated: false },
    "Semgrep could only partly parse, so they were not fully scanned",
  );
  assert.equal(
    named.reason,
    "parse-failure: 1 file(s) Semgrep could only partly parse, so they were not fully scanned: src/a.ts",
  );
  const failed: EngineResult = { ...base, status: "failed" };
  assert.equal(
    withParseFailures(failed, { parseFailures: ["x.ts"], truncated: false }),
    failed,
  );
});

await test("CLI install creates --dir when selected engines require no external install", async () => {
  const dir = join(
    tmpdir(),
    `cg-install-empty-${String(process.pid)}-${String(Date.now())}`,
  );
  try {
    const cli = join(import.meta.dirname, "..", "src", "quality-scan-cli.js");
    const result = spawnSync(
      process.execPath,
      [cli, "install", "--dir", dir, "--scanners", "eslint"],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(
      await readFile(join(dir, "install.json"), "utf8"),
    ) as { tools: Record<string, string>; errors: Record<string, string> };
    assert.deepEqual(manifest, { tools: {}, errors: {} });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("CLI run rejects repo-escaping baseline/exceptions paths and relative CODE_QUALITY_GIT_EXECUTABLE", () => {
  const git = systemGit(
    process.platform,
    process.env.CODE_QUALITY_GIT_EXECUTABLE,
  );
  const repo = mkdtempSync(join(tmpdir(), "cg-cli-guards-"));
  const out = join(repo, "out");
  try {
    assert.equal(
      spawnSync(git, ["init", "-q", repo], { encoding: "utf8" }).status,
      0,
    );
    assert.equal(
      spawnSync(
        git,
        ["-C", repo, "config", "user.email", "ci@example.invalid"],
        { encoding: "utf8" },
      ).status,
      0,
    );
    assert.equal(
      spawnSync(git, ["-C", repo, "config", "user.name", "CI"], {
        encoding: "utf8",
      }).status,
      0,
    );
    assert.equal(
      spawnSync(
        git,
        ["-C", repo, "commit", "--allow-empty", "-q", "-m", "init"],
        { encoding: "utf8" },
      ).status,
      0,
    );
    const cli = join(import.meta.dirname, "..", "src", "quality-scan-cli.js");
    const baseEnv = {
      PATH: process.env.PATH ?? "",
      CODE_QUALITY_GIT_EXECUTABLE: git,
    };
    for (const args of [
      ["--baseline", "../escape.json"],
      ["--baseline", "/etc/hosts"],
      ["--exceptions", "../escape.json"],
      ["--exceptions", "/etc/hosts"],
    ]) {
      const res = spawnSync(
        process.execPath,
        [
          cli,
          "run",
          "--repo",
          repo,
          "--out",
          out,
          "--scanners",
          "eslint",
          ...args,
        ],
        { encoding: "utf8", env: baseEnv },
      );
      assert.equal(res.status, 2, args.join(" "));
      assert.match(res.stderr, /must stay within repository/);
    }
    const badGit = spawnSync(
      process.execPath,
      [cli, "run", "--repo", repo, "--out", out, "--scanners", "eslint"],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "",
          CODE_QUALITY_GIT_EXECUTABLE: "bin/git",
        },
      },
    );
    assert.equal(badGit.status, 2);
    assert.match(badGit.stderr, /CODE_QUALITY_GIT_EXECUTABLE/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

await test("quality-scan-run preserves compatibility type exports", () => {
  const engine: InstallableEngine = "gitleaks";
  const downloader: Downloader = () => Promise.resolve(new Uint8Array());
  const bounded: BoundedFiles = { files: {}, omitted: 0, causes: {} };
  assert.equal(engine, "gitleaks");
  assert.equal(typeof downloader, "function");
  assert.equal(bounded.omitted, 0);
});
