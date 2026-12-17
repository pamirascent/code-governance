// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: committed-snapshot scanning against synthetic local Git fixtures with real Git, ESLint and TypeScript; not a hosted-service path.
import { createGitSandbox } from "./test-fixtures-common.js";
import { requireSupportedGit } from "./git-requirement.js";
import { writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
export async function fixture() {
  const { root, git } = await createGitSandbox("scanner-fixture-");
  await writeFile(join(root, "source.ts"), "const value: number = 1;\n");
  await writeFile(
    join(root, "eslint.config.mjs"),
    'throw new Error("CONFIG_MUST_NOT_RUN");',
  );
  await writeFile(
    join(root, "tsconfig.json"),
    '{"extends":"/SECRET-OUTSIDE-CONFIG","compilerOptions":{"plugins":[{"name":"trap"}]}}',
  );
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "fixture",
    "--no-verify",
  );
  const options = {
    gitExecutable: requireSupportedGit(),
    gitDirectory: join(root, ".git"),
    commitSha: git("rev-parse", "HEAD"),
  };
  return {
    root,
    git,
    options,
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}
