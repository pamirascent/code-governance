# Recursive GitHub Copilot PR review & delivery gate

Standing delivery gate for every BuildProveShip repository (`RRDPLAT-530`, `RRDPLAT-531`, `RRDPLAT-532`). Agents must verify once locally, push cleanly, iterate through GitHub Copilot PR reviews until completely clean, and merge only after `merge-proof` passes.

## Step-by-step gate

1. **Isolated worktree & Jira branch:** Work only in an isolated worktree on a Jira-key branch (`feature/<KEY>-<n>-<slug>`, `bugfix/`, `hotfix/`) rebased onto latest `origin/main`. Never mutate another agent's checkout or push directly to `main`.
2. **Targeted local verification before push (no repeated full suites):**
   - Run targeted unit/lint checks for changed files first.
   - On `hosted-merge-gate` repos, `pre-push` runs Tier 1 fast `check:push` (`< 60s`). On repos without hosted PR CI, run `pnpm run check` (through `buildproveship-hooks verify` / `run` or the repo's required test guard) **once** cleanly before pushing — never push repeatedly while CI is running or run duplicate back-to-back full suites.
3. **Open 1 clean PR (draft + `do-not-merge`):** Link the Jira key in the title/body, summarize changes, name every added guard/test, and report exact commands run.
4. **Recursive Copilot review loop (mandatory before merge):**
   - Request review from `copilot-pull-request-reviewer[bot]` (and wait for the review on the exact current PR head SHA using event/status checks, never a wasteful LLM polling loop).
   - Inspect every review comment and every unresolved GraphQL `reviewThreads` entry.
   - If **any** valid finding or unresolved thread exists:
     1. Fix every valid finding (and add a permanent guard/test per `buildproveship-code-quality` Rule 9 when a new defect class was found).
     2. Re-run targeted checks (and single local verification if required), commit, and push once.
     3. Reply to every review thread citing the fix commit SHA (or concise verified evidence if a false positive) and resolve each thread.
     4. Explicitly re-request `copilot-pull-request-reviewer[bot]` review on the **new head SHA**.
     5. Repeat until a fresh Copilot review on the latest head SHA returns **0 new findings** and **0 unresolved threads**.
5. **Merge & release verification:**
   - Confirm `pnpm exec buildproveship-hooks merge-proof` passes on the latest PR head SHA (`ci / ci` green on `hosted-merge-gate` repos, or verified local check elsewhere).
   - Mark PR ready (`gh pr ready`), remove `do-not-merge`, and squash-merge (`gh pr merge --squash --match-head-commit <SHA>`). Never `--admin` and never force-push.
   - If `package.json` version bumped, verify the automated `Release` workflow tags `vX.Y.Z`, attests, publishes, and serves a `200` public package page.
