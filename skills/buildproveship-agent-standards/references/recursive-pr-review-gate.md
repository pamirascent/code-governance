# Recursive GitHub Copilot PR review & delivery gate

Standing delivery gate for every BuildProveShip repository (`RRDPLAT-530`, `RRDPLAT-531`, `RRDPLAT-532`). Agents must verify once locally, push cleanly, iterate through GitHub Copilot PR reviews until completely clean, and merge only after `merge-proof` passes.

## Step-by-step gate

1. **Isolated worktree & Jira branch:** Work only in an isolated worktree on a Jira-key branch (`feature/<KEY>-<n>-<slug>`, `bugfix/`, `hotfix/`) rebased onto latest `origin/main`. Never mutate another agent's checkout or push directly to `main`.
2. **Targeted local verification before push (no repeated full suites):**
   - Run targeted unit/lint checks for changed files first (once cleanly). Local `pre-commit` (< 3 s) runs cached Prettier + `gitleaks`, and `pre-push` stays < 2 s (blocks `main` + immutable release tags) on verified `hosted-merge-gate` repos while Cloud CI (`ci / ci`) runs full suites; non-hosted consumers still run lock-free local `check` on clean branch pushes (`RRDPLAT-533`).
   - Run the **Mandatory Pre-PR Self-Audit Checklist** below against `git diff origin/main...HEAD` before opening or un-drafting a PR.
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

## Mandatory Pre-PR Self-Audit Checklist (Anti-Repeat Gate)

Before opening or marking any PR ready for review, verify all 7 recurring defect classes (PRs `#1167`, `#1171`–`#1176`, `RRDPLAT-608`):

- [ ] **Tenant / session / issuer / PII isolation:** All theme, session, audit, client, and storage keys are scoped deterministically to canonical `tenant + issuer + subject` (never ephemeral UUID fallbacks or double-hashed `communityKey`s); audit/activity entries store redacted metadata only; withdrawal/deletion purges derived data.
- [ ] **Credential-pinned URLs & hardened CI scripts:** Every outbound credentialed request (`Authorization: Bearer` in CI `curl` / smoke scripts) validates against a pinned `https://<approved-host>` allowlist, passes `--disable --globoff --proto '=https' --tlsv1.2`, separates generated URL strings from request option objects, and installs an `EXIT` trap immediately after `mktemp -d`.
- [ ] **Bounded in-memory caches & history stores:** Every long-lived `Map`/`Set` replay or dedup store enforces a fixed capacity and settled-only/TTL eviction plus payload-digest binding; persisted history arrays prune expired entries instead of hitting permanent schema caps.
- [ ] **Atomic staged writes & rollback:** Config, membership, and authority swaps stage temp files in-dir + `fsync` + `rename`, record rollback paths **before** moving live originals, and open SQLite only through the fenced owner-only helper.
- [ ] **Clean React state & interactive controls:** Query-driven UI gates on `isSuccess && data`; forms, `defaultValue` inputs, editors, and bearer-authenticated clients reset on identity/selection/token/revision changes; `busy`/unavailable `<Button href>` links drop `href` and block clicks; nullable editor instances are guarded; visible counts use filtered view data.
- [ ] **UI / OpenAPI / server contract parity:** No visible form field or upload control is silently dropped or rejected by its adapter; OpenAPI descriptions and auth claims match controller enforcement; shared status projections match UI rendering; new local/companion servers have positive and negative (`403`/`404`) contract tests.
- [ ] **Test classification & deterministic timing:** Every `.e2e.test.*` (and browser/child-process E2E test) declares `// Test classification: e2e` (never `integration` or `unit`); `.component.test.tsx` files contain zero real-time `setTimeout` / `sleep` waits (use fake timers or observable UI/promise assertions) and account for query `networkMode` in offline tests.
