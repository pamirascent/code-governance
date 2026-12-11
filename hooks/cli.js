#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { affectedProjects, affectedTests } from "./affected.js";
import { changedFiles } from "./changed-files.js";
import { runLocked } from "./check-lock.js";
import { commitMsg } from "./commit-msg.js";
import { install } from "./install.js";
import { lint } from "./lint.js";
import { runScriptCommand } from "./package-manager.js";
import { preCommit } from "./pre-commit.js";
import { prePush } from "./pre-push.js";
import { verifyClean } from "./verify-clean.js";
import { capture } from "./run.js";

const USAGE = `buildproveship-hooks <command>

  install               set up Husky and the three shared hooks (use as the "prepare" script)
  pre-commit            lint-staged (cached Prettier and ESLint on staged files), guardrails, then gitleaks
  commit-msg <file>     require a Jira key, and a Rules: line when a decision record changes
  pre-push              not main, Jira branch name, rebased on origin/main, then full local checks or an enforced hosted opt-in
  lint [eslint args]    ESLint with a persistent cache: changed files on a pull request, everything elsewhere
  affected tests|projects <tsconfig…>  print the test files, or the tsconfig projects, the PR's changes can affect
  verify                full npm run check (agents use this: one check at a time per machine)
  run [--] <cmd> [args] run a heavy command (npm ci, npm test, build, lint) under the machine-wide check lock
  verify-clean          install and check committed HEAD in a disposable clone
  claude-no-bypass      Claude Code PreToolUse hook: refuse commands that bypass the git hooks (reads the hook JSON on stdin)`;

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
    process.exitCode = prePush(root, readFileSync(0, "utf8"), rest[0], rest[1]);
    break;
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
    const check = runScriptCommand(root, "check");
    process.exitCode = runLocked(`verify ${root}`, check.command, check.args, {
      cwd: root,
    });
    break;
  }
  case "run": {
    const cmdArgs = rest[0] === "--" ? rest.slice(1) : rest;
    if (cmdArgs.length === 0) {
      console.error(USAGE);
      process.exitCode = 2;
      break;
    }
    const [cmd, ...args] = cmdArgs;
    process.exitCode = runLocked(
      `run ${cmdArgs.join(" ")} (${root})`,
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
