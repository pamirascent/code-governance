// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: committed-snapshot scanning against synthetic local Git fixtures with real Git, ESLint and TypeScript; not a hosted-service path.
import { fixture } from "./customer-fixture.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFile, readFile, rm, symlink, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCommittedSnapshot,
  omittedTotal,
  snapshotBounds,
} from "../src/committed-snapshot.js";
import { scanCommittedSource } from "../src/customer-scan.js";
import { runScannerProcess } from "../src/scanner-process.js";

const linux = { skip: process.platform !== "linux" };

await test(
  "symlinked object data is rejected before Git can read it",
  linux,
  async () => {
    const f = await fixture();
    try {
      const oid = f.git("hash-object", "source.ts");
      const object = join(
        f.root,
        ".git/objects",
        oid.slice(0, 2),
        oid.slice(2),
      );
      await rm(object);
      await symlink(join(f.root, "source.ts"), object);
      await assert.rejects(
        createCommittedSnapshot(f.options),
        /Committed snapshot unavailable/,
      );
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "semantic type errors are found; unresolved imports cannot claim completed coverage",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(
        join(f.root, "source.ts"),
        'export const value: number = "wrong";\n',
      );
      f.git("add", "source.ts");
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "type error",
        "--no-verify",
      );
      let report = await scanCommittedSource({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      assert.equal(report.scanners[1].state, "completed");
      assert.ok((report.scanners[1].findingCount ?? 0) > 0);
      await writeFile(
        join(f.root, "source.ts"),
        'import {value} from "missing-package"; export {value};\n',
      );
      f.git("add", "source.ts");
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "missing dependency",
        "--no-verify",
      );
      report = await scanCommittedSource({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      assert.equal(report.scanners[1].state, "limited");
      assert.ok((report.scanners[1].unresolvedDependencyCount ?? 0) > 0);
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "owned live supervisor cleans descendants even when tool exits first",
  linux,
  async () => {
    const result = await runScannerProcess({
      executable: process.execPath,
      cwd: tmpdir(),
      timeoutMs: 2000,
      outputLimit: 1024,
      args: [
        "-e",
        `const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}); console.log(child.pid); child.unref();`,
      ],
    });
    assert.equal(result.state, "exited");
    const pid = Number(result.stdout.toString().trim());
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    try {
      const stat = await readFile(`/proc/${String(pid)}/stat`, "utf8");
      assert.equal(stat.split(") ")[1]?.charAt(0), "Z");
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ENOENT"
      )
        throw error;
    }
  },
);

await test(
  "early supervisor exit with inherited pipe settles uncertain without signaling a reaped anchor",
  linux,
  async () => {
    const started = Date.now();
    const result = await runScannerProcess({
      executable: process.execPath,
      cwd: tmpdir(),
      timeoutMs: 100,
      outputLimit: 1024,
      args: [
        "-e",
        `const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setTimeout(()=>{},3000)'],{stdio:'inherit'}); child.unref(); process.kill(process.ppid,'SIGKILL'); process.exit(0);`,
      ],
    });
    assert.equal(result.state, "cleanup-uncertain");
    assert.ok(Date.now() - started < 4500);
    // The deliberately escaped test descendant naturally expires; no global/PID kill.
    await new Promise((resolve) => setTimeout(resolve, 1200));
  },
);

await test(
  "TypeScript source suppressions stay limited while ESLint inline disabling is ignored",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(
        join(f.root, "source.ts"),
        '// @ts-nocheck\n/* eslint-disable */\nconst unused: number = "wrong";\n',
      );
      f.git("add", "source.ts");
      f.git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "suppression",
        "--no-verify",
      );
      const report = await scanCommittedSource({
        ...f.options,
        commitSha: f.git("rev-parse", "HEAD"),
      });
      assert.ok((report.scanners[0].findingCount ?? 0) > 0);
      assert.equal(report.scanners[1].state, "limited");
      assert.equal(report.scanners[1].reason, "source-suppression-directive");
      assert.equal(report.scanners[1].sourceSuppressionCount, 1);
    } finally {
      await f.dispose();
    }
  },
);

const commitAll = (f: Awaited<ReturnType<typeof fixture>>, message: string) => {
  f.git("add", ".");
  f.git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    message,
    "--no-verify",
  );
  return f.git("rev-parse", "HEAD");
};
const pngLike = (size: number, tag = 0): Buffer => {
  const bytes = Buffer.alloc(size, tag);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  return bytes;
};

await test(
  "binary blobs over the text limit are skipped, counted and manifest-bound, not omitted",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.root, "shot.png"), pngLike(1048577));
      await writeFile(join(f.root, "small.png"), pngLike(2048));
      const sha = commitAll(f, "binary");
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: sha,
      });
      try {
        assert.equal(omittedTotal(snapshot.omitted), 0);
        assert.deepEqual(snapshot.skippedBinary, {
          count: 2,
          bytes: 1048577 + 2048,
        });
        // Not materialised and not counted toward the source budget.
        await assert.rejects(access(join(snapshot.directory, "shot.png")));
        await assert.rejects(access(join(snapshot.directory, "small.png")));
        assert.equal(
          snapshot.byteCount,
          (await readFile(join(f.root, "source.ts"))).length +
            (await readFile(join(f.root, "eslint.config.mjs"))).length +
            (await readFile(join(f.root, "tsconfig.json"))).length,
        );
        const first = snapshot.manifestSha256;
        // The skipped content is bound into the manifest: changing it changes the hash.
        await writeFile(join(f.root, "shot.png"), pngLike(1048577, 1));
        const changed = await createCommittedSnapshot({
          ...f.options,
          commitSha: commitAll(f, "changed"),
        });
        try {
          assert.notEqual(changed.manifestSha256, first);
        } finally {
          await changed.dispose();
        }
      } finally {
        await snapshot.dispose();
      }
      const report = await scanCommittedSource({
        ...f.options,
        commitSha: sha,
      });
      assert.deepEqual(report.source?.skippedBinary, {
        count: 2,
        bytes: 1048577 + 2048,
      });
      assert.equal(report.source.omitted["oversized-blob"], 0);
      // No omission means the snapshot no longer downgrades completed engines.
      assert.ok(
        report.scanners.every(
          (slot) => slot.reason !== "snapshot-entries-omitted",
        ),
      );
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "binary classification is by content: a text .png is scanned, an oversized text file is still omitted",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(join(f.root, "notes.png"), "plain text, not an image\n");
      await writeFile(
        join(f.root, "prefixed.pdf"),
        "%PDF-1.4 is only a prefix here\nAKIAIOSFODNN7EXAMPLE\n",
      );
      await writeFile(
        join(f.root, "big.json"),
        '{"a":"' + "x".repeat(snapshotBounds.sourceFileBytes + 1) + '"}',
      );
      await writeFile(join(f.root, "data.json"), pngLike(512));
      const sha = commitAll(f, "mixed");
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: sha,
      });
      try {
        assert.equal(
          await readFile(join(snapshot.directory, "notes.png"), "utf8"),
          "plain text, not an image\n",
        );
        assert.match(
          await readFile(join(snapshot.directory, "prefixed.pdf"), "utf8"),
          /AKIA/,
        );
        await assert.rejects(access(join(snapshot.directory, "data.json")));
        assert.equal(snapshot.omitted["oversized-blob"], 1);
        assert.deepEqual(snapshot.skippedBinary, { count: 1, bytes: 512 });
        assert.equal(omittedTotal(snapshot.omitted), 1);
      } finally {
        await snapshot.dispose();
      }
    } finally {
      await f.dispose();
    }
  },
);

await test(
  "binary caps fail closed: blobs over the per-file, count and total caps stay incomplete",
  linux,
  async () => {
    const f = await fixture();
    try {
      await writeFile(
        join(f.root, "huge.bin"),
        pngLike(snapshotBounds.binaryBlobBytes + 1),
      );
      for (let index = 0; index <= snapshotBounds.binaryFiles; index++)
        await writeFile(
          join(f.root, `b${String(index)}.bin`),
          Buffer.from([0, index & 255, index >> 8]),
        );
      const sha = commitAll(f, "caps");
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: sha,
      });
      try {
        assert.equal(snapshot.omitted["oversized-blob"], 1);
        assert.equal(snapshot.omitted["binary-limit"], 1);
        assert.equal(snapshot.skippedBinary.count, snapshotBounds.binaryFiles);
      } finally {
        await snapshot.dispose();
      }
      const report = await scanCommittedSource({
        ...f.options,
        commitSha: sha,
      });
      assert.ok(report.scanners.every((slot) => slot.state !== "completed"));
    } finally {
      await f.dispose();
    }
  },
);

await test("the total binary byte cap fails closed", linux, async () => {
  const f = await fixture();
  try {
    const each = snapshotBounds.binaryBlobBytes;
    const files = Math.floor(snapshotBounds.binaryTotalBytes / each) + 1;
    for (let index = 0; index < files; index++)
      await writeFile(
        join(f.root, `v${String(index)}.bin`),
        pngLike(each, index),
      );
    const sha = commitAll(f, "total");
    const snapshot = await createCommittedSnapshot({
      ...f.options,
      commitSha: sha,
    });
    try {
      assert.equal(snapshot.omitted["binary-limit"], 1);
      assert.equal(snapshot.skippedBinary.count, files - 1);
    } finally {
      await snapshot.dispose();
    }
  } finally {
    await f.dispose();
  }
});

await test(
  "skipped binaries do not consume the source byte budget (many binaries beyond sourceBytes)",
  linux,
  async () => {
    const f = await fixture();
    try {
      // 70 x 1 MiB binaries exceed the 64 MiB sourceBytes bound if they were counted.
      for (let index = 0; index < 70; index++)
        await writeFile(
          join(f.root, `i${String(index)}.png`),
          pngLike(1048576, index),
        );
      const sha = commitAll(f, "many images");
      const snapshot = await createCommittedSnapshot({
        ...f.options,
        commitSha: sha,
      });
      try {
        assert.equal(snapshot.skippedBinary.count, 70);
        assert.equal(omittedTotal(snapshot.omitted), 0);
      } finally {
        await snapshot.dispose();
      }
    } finally {
      await f.dispose();
    }
  },
);
