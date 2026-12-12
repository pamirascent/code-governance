#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { affectedProjects, affectedTests } from "./affected.js";
import { changedFiles } from "./changed-files.js";
import { runLocked } from "./check-lock.js";
import { commitMsg } from "./commit-msg.js";
import { recordPassed, verifyMergeProof } from "./hosted-check.js";
import { install } from "./install.js";
import { lint } from "./lint.js";
import { runScriptCommand } from "./package-manager.js";
import { preCommit } from "./pre-commit.js";
import { prePush } from "./pre-push.js";
import { verifyClean } from "./verify-clean.js";
import { capture, run } from "./run.js";

const USAGE = `buildproveship-hooks <command>

  install               set up Husky and the three shared hooks (use as the "prepare" script)
  pre-commit            format staged files (cached Prettier via lint-staged) and scan staged diff with gitleaks (< 3s)
  commit-msg <file>     require a Jira key in the commit subject
  pre-push              block direct pushes to main and protect immutable release tags (< 2s)
  merge-proof [sha]     verify merge readiness for HEAD or [sha] (green Cloud CI on hosted-merge-gate repos, or ~/.cache/bps-prepush-passed)
  lint [eslint args]    ESLint with a persistent cache: changed files on a pull request, everything elsewhere
  affected tests|projects <tsconfig…>  print the test files, or the tsconfig projects, the PR's changes can affect
  verify                run the repo's check script directly
  run [--tier heavy|light] [--] <cmd> [args]  run a command directly (lock-free pass-through)
  verify-clean          install and check committed HEAD in a disposable clone
  claude-no-bypass      Claude Code PreToolUse hook: refuse commands that bypass the git hooks (reads the hook JSON on stdin)`;

/**
 * Parse `buildproveship-hooks run [--tier heavy|light] [--] <cmd> [args...]`.
 * @param {string[]} args
 * @returns {{ tier?: "heavy" | "light"; cmdArgs: string[] } | { error: string }}
 */
function parseRunArgs(args) {
  /** @type {"heavy" | "light" | undefined} */
  let tier;
  let index = 0;
  while (index < args.length) {
    const token = args[index] ?? "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (token === "--tier" || token.startsWith("--tier=")) {
      const value = token === "--tier" ? args[index + 1] : token.slice(7);
      if (value !== "heavy" && value !== "light") {
        return {
          error: `run: invalid --tier "${value ?? ""}" (expected "heavy" or "light")`,
        };
      }
      tier = value;
      index += token === "--tier" ? 2 : 1;
      continue;
    }
    break;
  }
  return { tier, cmdArgs: args.slice(index) };
}

const [command, ...rest] = process.argv.slice(2);
const root =
  capture("git", ["rev-parse", "--show-toplevel"]).stdout.trim() ||
  process.cwd();

switch (command) {
  case "install":
    process.exitCode = install(process.cwd());
    break;
  case "pre-commit":
    process.exitCode = await preCommit(root);
    break;
  case "commit-msg":
    process.exitCode = commitMsg(rest[0] ?? ".git/COMMIT_EDITMSG");
    break;
  case "pre-push":
    process.exitCode = prePush(
      root,
      readFileSync(0, "utf8"),
      rest[0] ?? "",
      rest[1] ?? "",
    );
    break;
  case "merge-proof": {
    const targetRef = rest[0] ?? "HEAD";
    const resolved = capture(
      "git",
      ["rev-parse", "--verify", `${targetRef}^{commit}`],
      { cwd: root },
    );
    if (resolved.status !== 0) {
      console.error(
        `merge-proof: could not resolve commit "${targetRef}": ${resolved.stderr.trim()}`,
      );
      process.exitCode = 1;
      break;
    }
    const sha = resolved.stdout.trim();
    const proof = verifyMergeProof(root, sha);
    if (proof.ok) {
      console.log(
        proof.mode === "hosted"
          ? `merge-proof: ok (${proof.context} passed on ${proof.sha})`
          : `merge-proof: ok (local pre-push passed on ${proof.sha})`,
      );
    } else {
      console.error(`merge-proof: blocked (${proof.reason})`);
      process.exitCode = 1;
    }
    break;
  }
  case "affected": {
    const [what, ...projects] = rest;
    const result = changedFiles(root, process.env);
    if ("error" in result) {
      console.error(`affected: could not list changed files: ${result.error}`);
      process.exitCode = 1;
    } else if (what === "tests" || what === "projects") {
      const picked =
        what === "tests"
          ? affectedTests(root, result.files)
          : affectedProjects(root, projects, result.files);
      process.stdout.write(picked.map((file) => `${file}\n`).join(""));
    } else {
      console.error(USAGE);
      process.exitCode = 2;
    }
    break;
  }
  case "lint":
    process.exitCode = lint(root, process.env, rest);
    break;
  case "verify-clean":
    process.exitCode = verifyClean(root);
    break;
  case "verify": {
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      if (
        pkg?.["buildproveship-hooks"]?.["push-policy"] === "hosted-merge-gate"
      ) {
        console.error(
          `verify: ${root} uses hosted-merge-gate (ci / ci); routine pushes only need focused local checks and git push.`,
        );
      }
    } catch {
      // Missing or invalid package.json is handled by runScriptCommand below.
    }
    const check = runScriptCommand(root, "check");
    const status = run(check.command, check.args, { cwd: root });
    if (status === 0) {
      const dirty = capture("git", ["status", "--porcelain"], { cwd: root });
      const head = capture("git", ["rev-parse", "--verify", "HEAD^{commit}"], {
        cwd: root,
      });
      if (dirty.status === 0 && !dirty.stdout.trim() && head.status === 0) {
        recordPassed(head.stdout.trim());
      }
    }
    process.exitCode = status;
    break;
  }
  case "run": {
    const parsed = parseRunArgs(rest);
    if ("error" in parsed) {
      console.error(parsed.error);
      console.error(USAGE);
      process.exitCode = 2;
      break;
    }
    if (parsed.cmdArgs.length === 0) {
      console.error(USAGE);
      process.exitCode = 2;
      break;
    }
    const [cmd = "", ...args] = parsed.cmdArgs;
    process.exitCode = runLocked(
      `run ${parsed.cmdArgs.join(" ")} (${root})`,
      cmd,
      args,
      { cwd: process.cwd() },
    );
    break;
  }
  default:
    console.error(USAGE);
    process.exitCode = command ? 2 : 0;
}
