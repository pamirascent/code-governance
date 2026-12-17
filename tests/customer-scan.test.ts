// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: committed-snapshot scanning against synthetic local Git fixtures with real Git, ESLint and TypeScript; not a hosted-service path.
import { fixture } from "./customer-fixture.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  writeFile,
  readFile,
  rm,
  symlink,
  access,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCommittedSnapshot,
  SnapshotError,
  snapshotBounds,
} from "../src/committed-snapshot.js";
import { scanCommittedSource } from "../src/customer-scan.js";
import { runScannerProcess } from "../src/scanner-process.js";

const linux = { skip: process.platform !== "linux" };

await test(
  "real bounded processes scrub credentials and reject failure, timeout and oversized output",
  linux,
  async () => {
    const base = {
      executable: process.execPath,
      cwd: tmpdir(),
      timeoutMs: 2000,
      outputLimit: 1024,
    };
    process.env.SCANNER_TEST_CREDENTIAL = "SECRET_TRAP";
    try {
      const result = await runScannerProcess({
        ...base,
        args: [
          "-e",
          'console.log(process.env.SCANNER_TEST_CREDENTIAL ?? "absent")',
        ],
      });
      assert.equal(result.state, "exited");
      assert.equal(result.stdout.toString(), "absent\n");
    } finally {
      delete process.env.SCANNER_TEST_CREDENTIAL;
    }
    assert.equal(
      (
        await runScannerProcess({
          ...base,
          executable: "/missing-scanner",
          args: [],
        })
      ).state,
      "failed",
    );
    assert.equal(
      (await runScannerProcess({ ...base, executable: "node", args: [] }))
        .state,
      "failed",
    );
    assert.equal(
      (
        await runScannerProcess({
          ...base,
          timeoutMs: 30,
          args: ["-e", "setInterval(()=>{},1000)"],
        })
      ).state,
      "timed-out",
    );
    assert.equal(
      (
        await runScannerProcess({
          ...base,
          args: ["-e", 'process.stderr.write("SECRET".repeat(1000))'],
        })
      ).state,
      "output-limit",
    );
    const nonzero = await runScannerProcess({
      ...base,
      args: ["-e", "process.exit(9)"],
    });
    assert.equal(nonzero.state === "exited" && nonzero.code, 9);
  },
);

await test(
  "source failures return sanitized all-slot reports; early supervisor death stops the pipeline and retains data",
  linux,
  async () => {
    const invalid = await scanCommittedSource({
      gitExecutable: "/SECRET_MISSING_GIT",
      gitDirectory: "/SECRET_MISSING_STORE",
      commitSha: "a".repeat(40),
    });
    assert.equal(invalid.status, "incomplete");
    assert.equal(invalid.sourceError, "source-unavailable");
    assert.equal(invalid.scanners.length, 7);
    assert.ok(invalid.scanners.every((slot) => slot.evidence === "none"));
    assert.ok(!JSON.stringify(invalid).includes("SECRET"));
    const f = await fixture();
    const oldTmp = process.env.TMPDIR;
    try {
      const marker = join(f.root, "called");
      const executable = join(f.root, "anchor-death");
      await writeFile(
        executable,
        `#!/bin/sh\nprintf x >> ${JSON.stringify(marker)}\nkill -KILL "$PPID"\nexit 0\n`,
        { mode: 0o700 },
      );
      process.env.TMPDIR = f.root;
      const report = await scanCommittedSource({
        ...f.options,
        gitExecutable: executable,
      });
      assert.equal(report.sourceError, "cleanup-uncertain");
      assert.equal(report.cleanup, "uncertain-retained");
      assert.equal(await readFile(marker, "utf8"), "x");
      assert.ok(report.scanners.every((slot) => slot.evidence === "none"));
      assert.ok(
        (await readdir(f.root)).some((name) =>
          name.startsWith("code-quality-snapshot-"),
        ),
      );
      assert.ok(!JSON.stringify(report).includes(f.root));
    } finally {
      if (oldTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = oldTmp;
      await f.dispose();
    }
  },
);

await test(
  "snapshot reads immutable blobs, ignores checkout changes and cleans up",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.root, "source.ts"), "DIRTY_SECRET");
      await writeFile(join(f.root, "untracked.ts"), "UNTRACKED_SECRET");
      const snapshot = await createCommittedSnapshot(f.options);
      assert.equal(
        await readFile(join(snapshot.directory, "source.ts"), "utf8"),
        "const value: number = 1;\n",
      );
      await assert.rejects(access(join(snapshot.directory, "untracked.ts")));
      assert.equal(snapshot.fileCount, 3);
      assert.match(snapshot.manifestSha256, /^[a-f0-9]{64}$/);
      await snapshot.dispose();
      await assert.rejects(access(snapshot.directory));
      await assert.rejects(
        createCommittedSnapshot({ ...f.options, commitSha: "a".repeat(40) }),
        /Committed snapshot unavailable/,
      );
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "snapshot rejects commit and blob bytes that do not match Git object IDs",
  linux,
  async () => {
    const f = await fixture();
    try {
      for (const type of ["commit", "blob"]) {
        const executable = join(f.root, `alter-${type}`);
        await writeFile(
          executable,
          `#!/bin/sh\nif [ "$4:$5" = 'cat-file:${type === "blob" ? "--batch" : type}' ]; then\n  /usr/bin/git "$@" | /usr/bin/sed 's/const value/const other/;s/^tree /Tree /' \nelse\n  exec /usr/bin/git "$@"\nfi\n`,
          { mode: 0o700 },
        );
        await assert.rejects(
          createCommittedSnapshot({ ...f.options, gitExecutable: executable }),
          /Committed snapshot unavailable/,
        );
      }
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "symlink, submodule, non-ASCII and oversized entries are counted as omitted, never clean",
  linux,
  async () => {
    const f = await fixture();
    try {
      await symlink("/outside-secret", join(f.root, "link"));
      await writeFile(
        join(f.root, "big.bin"),
        "x".repeat(snapshotBounds.sourceFileBytes + 1),
      );
      await writeFile(join(f.root, "caf\u00e9.ts"), "export const a = 1;\n");
      f.git("add", ".");
      f.git(
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${"1".repeat(40)},vendor-sub`,
      );
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "unsupported entries",
        "--no-verify",
      );
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      try {
        assert.deepEqual(snapshot.omitted, {
          symlink: 1,
          submodule: 1,
          "oversized-blob": 1,
          "unsupported-path": 1,
          "binary-limit": 0,
        });
        assert.equal(snapshot.fileCount, 3);
        await assert.rejects(access(join(snapshot.directory, "link")));
        await assert.rejects(access(join(snapshot.directory, "big.bin")));
      } finally {
        await snapshot.dispose();
      }
      // The omissions are bound into the manifest hash and no slot may stay completed.
      const report = await scanCommittedSource({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      assert.equal(report.source?.omitted.symlink, 1);
      assert.ok(report.scanners.every((slot) => slot.state !== "completed"));
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "trees beyond the old 1000-entry bound snapshot, with a named hard cap",
  linux,
  async () => {
    const f = await fixture();
    try {
      for (let index = 0; index < 1100; index++)
        await writeFile(
          join(f.root, `f${String(index)}.txt`),
          `${String(index)}\n`,
        );
      f.git("add", ".");
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "many files",
        "--no-verify",
      );
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      try {
        assert.equal(snapshot.fileCount, 1103);
        assert.deepEqual(snapshot.omitted, {
          symlink: 0,
          submodule: 0,
          "oversized-blob": 0,
          "unsupported-path": 0,
          "binary-limit": 0,
        });
      } finally {
        await snapshot.dispose();
      }
      const sourceFiles: number = snapshotBounds.sourceFiles;
      assert.ok(sourceFiles >= 1100);
      assert.ok(Number.isSafeInteger(snapshotBounds.sourceFiles));
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "shallow history and external object alternates fail closed with a named reason",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.root, ".git/shallow"), `${f.options.commitSha}\n`);
      await assert.rejects(
        createCommittedSnapshot(f.options),
        (error: unknown) =>
          error instanceof SnapshotError && error.detail === "shallow-history",
      );
      await rm(join(f.root, ".git/shallow"));
      await writeFile(
        join(f.root, ".git/objects/info/alternates"),
        "/outside-object-store\n",
      );
      await assert.rejects(
        createCommittedSnapshot(f.options),
        (error: unknown) =>
          error instanceof SnapshotError && error.detail === "alternates",
      );
      const report = await scanCommittedSource(f.options);
      assert.equal(report.sourceError, "source-unavailable");
      assert.equal(report.sourceDetail, "alternates");
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "real ESLint and TypeScript executions never load project configs or certify full coverage",
  linux,
  async () => {
    const f = await fixture();
    try {
      const report = await scanCommittedSource(f.options);
      assert.equal(report.status, "incomplete");
      assert.equal(report.projectTypeCheck, "fixed-profile-only");
      assert.equal(report.source?.checkoutIncluded, false);
      assert.equal(report.scanners.length, 7);
      assert.equal(report.scanners[0].state, "completed");
      assert.equal(report.scanners[1].state, "completed");
      assert.equal(report.scanners[1].coverage, "fixed-semantic-profile");
      assert.equal(report.scanners[0].evidence, "executed");
      assert.ok(
        report.scanners.slice(2).every((slot) => slot.state === "missing"),
      );
      assert.ok(!JSON.stringify(report).includes(f.root));
      assert.ok(!JSON.stringify(report).includes("SECRET"));
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "isolated Git ignores original config includes and replacement refs",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.root, "source.ts"), "REPLACEMENT_SECRET");
      f.git("add", "source.ts");
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "replacement",
        "--no-verify",
      );
      f.git("replace", f.options.commitSha, f.git("rev-parse", "HEAD"));
      await writeFile(
        join(f.root, "broken-config"),
        "THIS IS INVALID GIT CONFIG",
      );
      await writeFile(
        join(f.root, ".git/config"),
        `[include]\npath = ${join(f.root, "broken-config")}\n`,
      );
      const snapshot = await createCommittedSnapshot(f.options);
      try {
        assert.equal(
          await readFile(join(snapshot.directory, "source.ts"), "utf8"),
          "const value: number = 1;\n",
        );
      } finally {
        await snapshot.dispose();
      }
    } finally {
      await f.dispose();
    }
  },
);
