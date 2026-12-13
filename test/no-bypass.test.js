// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the Claude Code no-bypass hook matcher, the hook process (exit code 2 on a bypass), the shipped settings template, and sync/skill-drift of the hook files in a throwaway repo; not Claude Code itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { syncSkill } from "../guardrails/skill.js";
import { bypassReason } from "../hooks/no-bypass.js";

const HOOK = join(import.meta.dirname, "../hooks/no-bypass.js");
const TEMPLATE = join(import.meta.dirname, "../templates/claude-settings.json");

const BLOCKED = [
  "git commit --no-verify -m 'x'",
  "git push --no-verify",
  "git commit -m x --no-verify",
  "git commit -n -m x",
  "git commit -m x -n",
  "git commit -an -m x",
  "git commit -nm x",
  "git -C repo commit -n",
  "cd repo && git add . && git commit -n -m x",
  "/usr/bin/git commit -n",
  'bash -c "git commit -n -m x"',
  "HUSKY=0 git commit -m x",
  "export HUSKY=0; git push",
  "env HUSKY=0 git push",
  'HUSKY="0" git push',
  "git -c core.hooksPath=/dev/null commit -m x",
  "git config core.hooksPath /dev/null",
  "git config --local core.hookspath .git/hooks",
  "git -c core.hooksPath=.git/hooks push",
];

const ALLOWED = [
  "git commit -m 'RRDPLAT-1: x'",
  "git commit -am 'RRDPLAT-1: x'",
  "git commit -m 'RRDPLAT-1: not -n here'",
  "git commit -m RRDPLAT-1:x -- -n",
  "git push -n",
  "git push --dry-run",
  "git log -n 5",
  "git diff -n",
  "npm run check",
  "HUSKY=1 git commit -m x",
  "HUSKY=00 git commit -m x",
  "git merge --no-ff feature",
  "git worktree add -b feature/RRDPLAT-1-x ../wt origin/main",
  "ls -n",
  "echo commit -n",
];

test("the matcher refuses every way to skip the git hooks", () => {
  for (const command of BLOCKED)
    assert.ok(bypassReason(command), `should block: ${command}`);
});

test("the matcher lets ordinary git and shell commands through", () => {
  for (const command of ALLOWED)
    assert.equal(bypassReason(command), undefined, `should allow: ${command}`);
});

/** @param {unknown} payload */
function runHook(payload) {
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
  });
}

test("the hook process exits 2 with a reason for a bypass and 0 for everything else", () => {
  const blocked = runHook({
    tool_name: "Bash",
    tool_input: { command: "git commit --no-verify -m x" },
  });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /bypasses the git hooks/);
  for (const payload of [
    { tool_name: "Bash", tool_input: { command: "npm run check" } },
    // Only the Bash tool is inspected.
    { tool_name: "Write", tool_input: { command: "git commit -n" } },
  ])
    assert.equal(runHook(payload).status, 0);
  const garbage = spawnSync(process.execPath, [HOOK], {
    input: "not json",
    encoding: "utf8",
  });
  assert.equal(garbage.status, 0);
});

test("the settings template keeps the no-bypass PreToolUse hook on Bash", () => {
  const settings = JSON.parse(readFileSync(TEMPLATE, "utf8"));
  const entry = settings.hooks?.PreToolUse?.find(
    (/** @type {{ matcher?: string }} */ e) => e.matcher === "Bash",
  );
  assert.ok(
    entry,
    "templates/claude-settings.json lost its Bash PreToolUse hook",
  );
  assert.ok(
    entry.hooks.some(
      (/** @type {{ type: string; command: string }} */ h) =>
        h.type === "command" && h.command === "pnpm exec bps-no-bypass-hook",
    ),
    "the hook must use the package binary",
  );
});

test("this repo's own copies match what sync writes, so the hook really is active here", () => {
  const root = join(import.meta.dirname, "..");
  assert.equal(existsSync(join(root, ".claude/hooks/no-bypass.js")), false);
  const own = JSON.parse(
    readFileSync(join(root, ".claude/settings.json"), "utf8"),
  );
  assert.equal(
    own.hooks.PreToolUse[0].hooks[0].command,
    "pnpm --silent run bps-no-bypass-hook",
  );
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(
    manifest.scripts["bps-no-bypass-hook"],
    "node hooks/no-bypass.js",
  );
});

test("sync writes the hook, merges settings.json and adds the rule text; skill-drift warns until then", async () => {
  const root = mkdtempSync(join(tmpdir(), "no-bypass-sync "));
  try {
    spawnSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "fixture" }),
    );
    writeFileSync(
      join(root, "AGENTS.md"),
      "# Agents\n\nskills/buildproveship-code-quality/SKILL.md skills/buildproveship-rules/SKILL.md\n",
    );
    writeFileSync(
      join(root, "CLAUDE.md"),
      "skills/buildproveship-code-quality/SKILL.md skills/buildproveship-rules/SKILL.md\n",
    );
    mkdirSync(join(root, ".claude"));
    writeFileSync(
      join(root, ".claude/settings.json"),
      JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }),
    );
    spawnSync("git", ["add", "-A"], { cwd: root });

    const before = (await findAll(root)).filter(
      (f) => f.rule === "skill-drift" && f.severity === "warning",
    );
    const paths = new Set(before.map((f) => f.path));
    for (const path of [".claude/settings.json", "AGENTS.md", "CLAUDE.md"])
      assert.ok(paths.has(path), `no warning for ${path}`);

    const copiedHook = join(root, ".claude/hooks/no-bypass.js");
    mkdirSync(join(root, ".claude/hooks"));
    writeFileSync(copiedHook, "custom");
    await assert.rejects(syncSkill(root), /customized/);
    assert.equal(readFileSync(copiedHook, "utf8"), "custom");
    writeFileSync(copiedHook, readFileSync(HOOK));
    writeFileSync(
      join(root, ".claude/settings.json"),
      JSON.stringify({
        permissions: { allow: ["Bash(ls)"] },
        hooks: {
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command:
                    'node "$CLAUDE_PROJECT_DIR/.claude/hooks/no-bypass.js"',
                },
              ],
            },
          ],
        },
      }),
    );
    await syncSkill(root);
    spawnSync("git", ["add", "-A"], { cwd: root });
    const settings = JSON.parse(
      readFileSync(join(root, ".claude/settings.json"), "utf8"),
    );
    assert.equal(existsSync(join(root, ".claude/hooks/no-bypass.js")), false);
    assert.deepEqual(settings.permissions, { allow: ["Bash(ls)"] });
    assert.equal(settings.hooks.PreToolUse.length, 1);
    assert.match(
      readFileSync(join(root, "AGENTS.md"), "utf8"),
      /## Git hooks are the gate \(all agents\)/,
    );
    const after = (await findAll(root)).filter(
      (f) => f.severity === "warning" || f.rule === "skill-drift",
    );
    assert.deepEqual(after, []);

    // A second sync changes nothing (no duplicate hook entry).
    await syncSkill(root);
    assert.equal(
      JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"))
        .hooks.PreToolUse.length,
      1,
    );

    // Dropping the hook from settings.json is reported again.
    writeFileSync(join(root, ".claude/settings.json"), "{}\n");
    spawnSync("git", ["add", "-A"], { cwd: root });
    const dropped = (await findAll(root)).filter(
      (f) => f.path === ".claude/settings.json",
    );
    assert.equal(dropped.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("package.json exposes bps-no-bypass-hook in bin and files, and packed-package bin execution preserves hook behavior", () => {
  const root = join(import.meta.dirname, "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.bin?.["bps-no-bypass-hook"], "./hooks/no-bypass.js");
  assert.ok(
    Array.isArray(pkg.files) && pkg.files.includes("hooks/*.js"),
    "package.json files must include hooks/*.js",
  );

  const base = mkdtempSync(join(tmpdir(), "bps-no-bypass-pack-"));
  try {
    const pack = spawnSync(
      "npm",
      ["pack", "--ignore-scripts", "--pack-destination", base],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(pack.status, 0, pack.stdout + pack.stderr);
    const archive = readdirSync(base).find((name) => name.endsWith(".tgz"));
    assert.ok(archive, "expected packed tarball");

    const consumerRoot = join(base, "consumer");
    const packedDir = join(
      consumerRoot,
      "node_modules/@pamirascent/code-governance",
    );
    const binDir = join(consumerRoot, "node_modules/.bin");
    mkdirSync(packedDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const unpack = spawnSync(
      "tar",
      ["-xzf", join(base, archive), "-C", packedDir, "--strip-components=1"],
      { encoding: "utf8" },
    );
    assert.equal(unpack.status, 0, unpack.stderr);

    const packedPkg = JSON.parse(
      readFileSync(join(packedDir, "package.json"), "utf8"),
    );
    const binRel = packedPkg.bin?.["bps-no-bypass-hook"];
    assert.equal(binRel, "./hooks/no-bypass.js");
    const packedHook = join(packedDir, binRel);
    assert.ok(
      (statSync(packedHook).mode & 0o111) !== 0,
      "packed hooks/no-bypass.js must preserve executable mode",
    );

    const binLink = join(binDir, "bps-no-bypass-hook");
    symlinkSync(join("..", "@pamirascent", "code-governance", binRel), binLink);

    const blocked = spawnSync(binLink, [], {
      cwd: consumerRoot,
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "git commit --no-verify -m x" },
      }),
      encoding: "utf8",
    });
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /bypasses the git hooks/);

    const allowed = spawnSync(binLink, [], {
      cwd: consumerRoot,
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "npm run check" },
      }),
      encoding: "utf8",
    });
    assert.equal(allowed.status, 0);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
