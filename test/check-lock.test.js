// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the machine-wide check lock with real processes and a temporary lock folder; not the npm check it guards.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { HELD_ENV, withCheckLock } from "../hooks/check-lock.js";

const root = mkdtempSync(join(tmpdir(), "check-lock-"));
after(() => rmSync(root, { recursive: true, force: true }));
const LOCK_MODULE = fileURLToPath(
  new URL("../hooks/check-lock.js", import.meta.url),
);

/** @param {string} name */
function lockDir(name) {
  const dir = join(root, name);
  process.env["BPS_CHECK_LOCK_DIR"] = dir;
  return dir;
}

test("two checks never run at the same time: the second waits for the first", async () => {
  const dir = lockDir("serial");
  const log = join(root, "serial.log");
  // Each child holds the lock for 1.5 s and writes start/end marks; overlapping checks would interleave them.
  const script = `import { appendFileSync } from "node:fs";
import { withCheckLock } from ${JSON.stringify(LOCK_MODULE)};
withCheckLock(process.env.LOCK_LABEL ?? "child", () => {
  appendFileSync(${JSON.stringify(log)}, "start\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  appendFileSync(${JSON.stringify(log)}, "end\\n");
  return 0;
});`;
  const runChild = (/** @type {string} */ label) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", script],
        {
          env: {
            ...process.env,
            BPS_CHECK_LOCK_DIR: dir,
            LOCK_LABEL: label,
            [HELD_ENV]: "",
          },
          stdio: "ignore",
        },
      );
      child.on("exit", resolve);
    });
  const codes = await Promise.all([runChild("a"), runChild("b")]);
  assert.deepEqual(codes, [0, 0]);
  const { readFileSync } = await import("node:fs");
  assert.equal(readFileSync(log, "utf8"), "start\nend\nstart\nend\n");
  assert.equal(existsSync(dir), false, "the lock is released after the check");
});

test("a lock left by a process that is gone is taken over", () => {
  const dir = lockDir("stale");
  mkdirSync(dir);
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: 2 ** 22 + 12345,
      host: hostname(),
      label: "crashed",
    }),
  );
  assert.equal(
    withCheckLock("next", () => 0, { env: {}, maxWaitMs: 1000 }),
    0,
  );
});

test("a live holder makes the next check give up after the wait limit, with a message", () => {
  const dir = lockDir("busy");
  mkdirSync(dir);
  writeFileSync(
    join(dir, "owner.json"),
    JSON.stringify({ pid: process.pid, host: hostname(), label: "other" }),
  );
  let ran = false;
  const status = withCheckLock("waiter", () => ((ran = true), 0), {
    env: {},
    maxWaitMs: 1,
  });
  assert.equal(status, 1);
  assert.equal(ran, false);
  rmSync(dir, { recursive: true, force: true });
});

test("a nested check inside a locked one does not wait on its own parent", () => {
  lockDir("nested");
  const status = withCheckLock(
    "outer",
    (env) => {
      assert.equal(env[HELD_ENV], "1");
      return withCheckLock("inner", () => 7, { env, maxWaitMs: 1 });
    },
    { env: {} },
  );
  assert.equal(status, 7);
});
