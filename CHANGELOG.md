# Changelog

## 14.36.0 (2026-12-15)

- RRDPLAT-608 (#274) adds BPS-LESSON-004 through BPS-LESSON-010 (AR-001 through AR-007) and updates the canonical `skills/` guidance. Five new rules warn by default — `ci-curl-unpinned-bearer`, `unbounded-replay-cache`, `non-atomic-config-write`, `e2e-test-classification` and `component-test-realtime-wait`.
- RRDPLAT-612 (#275) adds BPS-LESSON-011 through BPS-LESSON-017 (AR-014 through AR-020), hardens the `ci-curl` parser and adds four Wave 2 rules that warn by default — `then-two-arg-mount-handler`, `catch-all-client-error-status`, `non-canonical-digest-stringify` and `sync-revoke-object-url`. The new `evolve:harvest` command (`guardrails/evolve-cli.js`) supports a read-only autonomous evolution workflow that proposes changes for human review.

## 14.35.0 (2026-12-13)

- BPSCQ-17 and RRDPLAT-525 add verified review suggestions and three SCM adapters. BPSCQ-21 adds five language profiles and rejects mixed Semgrep bundles. BPSCQ-13 and BPSCQ-16 add scoped, advisory symbol comparison.

## 14.34.0 (2026-12-13)

- BPSCQ-2, BPSCQ-4, BPSCQ-5, BPSCQ-7, BPSCQ-8, BPSCQ-9, BPSCQ-10, BPSCQ-11, BPSCQ-12, BPSCQ-15 add scoped scanner imports, a pinned runner, paged Python evidence, multi-engine comparisons and LCOV, Cobertura and V8 gate inputs. Customer Semgrep use is blocked pending BPSCQ-14.

## 14.33.0 (2026-12-13)

- RRDPLAT-150, RRDPLAT-156, RRDPLAT-167, RRDPLAT-278, RRDPLAT-287, RRDPLAT-320, RRDPLAT-323, RRDPLAT-460:
  - Added warn-only TS program & memory guardrails (`tsconfig-overlap`, `duplicate-typecheck`, `generated-ts-in-program`, `memory-budget`), PR gate & package-manager pin guardrails (`package-manager-pin`, `workflow-missing-security-scan`, `workflow-missing-guardrails`), and Nov 2026 defect guardrails (`ts-nocheck`, `unexplained-any`, `python-suppression-without-reason`).
  - Updated `hooks/pre-push.js` tag ancestry checks to use the target remote's `main` (`FETCH_HEAD`) with regression tests for tag-only and mixed branch+tag pushes.
  - Strengthened retired alias/config detection (`releaseready-code-quality`, `legacy-guardrails-config`) in `skillDrift`, `old-code-rules.js`, and `arch-guard.js`.
  - Decomposed `src/quality-scan-run.ts`, `guardrails/rules.js`, `guardrails/ci-rules.js`, and `guardrails/skill.js` below 500 LOC, eliminated internal code clones, and lowered `buildproveship-guardrails.json` `jscpd.threshold` to `0.25%` (measured `0.17%`).

## 14.32.0 (2026-12-13)

- RRDPLAT-565 / RRDPLAT-566 add the opt-in architecture ratchet, shared lint presets and agent guidance, and migrate hook sync to the package binary.

## 14.31.2 (2026-12-13)

- RRDPLAT-567 clears inherited npm tokens, checks GitHub OIDC availability and enables verbose npm exchange diagnostics for both public publishing paths.

## 14.31.1 (2026-12-12)

- RRDPLAT-567 verifies npm backfill attestations against the main branch and the exact tagged commit. Historical releases use the backfill dist-tag to preserve latest.

## 14.31.0 (2026-12-12)

- RRDPLAT-567 standardizes cloud-native, zero-Mac-dependency developer and cloud-agent environments:
  - Updates `package.json` (`publishConfig.access: "public"`, removing the hardcoded GitHub Packages `registry` override) and `.github/workflows/release.yml` to dual-publish to GitHub Packages and—once `vars.ENABLE_NPMJS_PUBLISH == 'true'` is set after one-time `npmjs.org` Trusted Publisher linking—public `registry.npmjs.org` via npm OIDC (`id-token: write`, `--provenance`) with zero long-lived `NPM_TOKEN`.
  - Adds `templates/devcontainer-node.json`, `templates/devcontainer-terraform.json` (exported via `package.json`), `.devcontainer/devcontainer.json`, and `docs/cloud-agent-environments.md`, and removes hardcoded local volume paths from `CLAUDE.md`, `AGENTS.md`, `templates/AGENTS.md`, `docs/working-without-claude.md`, and `skills/buildproveship-rules/references/owner-rules.md`. Guards: `test/release-npmjs-oidc.test.js`, `test/devcontainer-templates.test.js`.

## 14.30.0 (2026-12-12)

- RRDPLAT-538 exports `bps-no-bypass-hook` (`./hooks/no-bypass.js`) in `package.json` `bin` (covered by `files: ["hooks/*.js"]`), marks `hooks/no-bypass.js` executable (`100755`), documents the one-line invocation for sibling repositories (`ARCH-31` / `RRDPLAT-565`) in `README.md`, and adds unit tests in `test/no-bypass.test.js` (including symlinked bin execution).

## 14.29.0 (2026-12-12)

- RRDPLAT-533 replaces heavy custom local git hooks and the machine-wide `~/.cache/bps-check.lock` mutex with the industry-standard thin-hook + Cloud CI workflow:
  - Simplifies `hooks/lint-staged.config.js` and `hooks/pre-commit.js` (< 3 s budget) to cached Prettier on staged files plus `gitleaks git --staged`, removing local ESLint and `buildproveship-guardrails --static` from `pre-commit`.
  - Simplifies `hooks/pre-push.js` (< 2 s budget) to block direct pushes to `main` and protect immutable release tags (valid semver format, no delete/move), removing local `check`/`check:push` execution, `git fetch`/rebase blocking, branch-age limits, dirty-tree blocking, and `~/.cache/bps-prepush-passed` writes.
  - Simplifies `hooks/commit-msg.js` to the lightweight Jira key subject check (< 50 ms).
  - Retires the `~/.cache/bps-check.lock` mutex and FIFO queue across `hooks/check-lock.js` (lock-free pass-through), `hooks/cli.js`, `guardrails/cli.js`, `hooks/lint.js`, and `hooks/verify-clean.js`.
  - Adds `.github/workflows/pr.yml` (`ci / ci`) for `pamirascent/code-governance` and updates templates, skills (`buildproveship-rules`, `buildproveship-code-quality`, `buildproveship-agent-standards`), docs, and hook tests (`test/hooks.test.js`, `test/check-lock.test.js`, `test/commit-msg.test.js`, `test/lint-staged-ignored.test.js`, `test/lint-staged-package.test.js`, `test/hosted-check.test.js`).

## 14.28.0 (2026-12-12)

- RRDPLAT-532 audits cross-repo agent skills against Google Gemini API & Antigravity best practices and establishes `skills/` as the single canonical skill library in `@pamirascent/code-governance`:
  - Deduplicates `skill/` into `skills/`, updates `package.json`, `hooks/commit-msg.js`, docs, and tests, adds a self-sync guard plus `--pack` / `--skills` / `skills.include` opt-in sync in `guardrails/skill.js` and `guardrails/cli.js`, and warns/cleans retired `releaseready-design-guardrails` aliases.
  - Refactors `skills/buildproveship-code-quality/SKILL.md` for progressive disclosure by moving the smell lookup table to `references/smell-to-fix.md`.
  - Consolidates `buildproveship-design-guardrails` (modernized to `--bps-v8-*` and `pnpm`) and `curate-agent-lessons` (`BPS-LESSON-*`), and adds `cloud-platform.md` (UAT 45-min idle auto-stop, 80h/mo budget, offline Terraform gates) and `continuous-deployment.md` under `skills/buildproveship-rules/references/products/` plus updated `owner-rules.md`.
  - Adds `skills/buildproveship-agent-standards/` (`ai-cost-and-model-routing.md`, `recursive-pr-review-gate.md`, `agent-security-and-evals.md`), 8 Production Specialized Agent skill packs (`skills/agent-*/SKILL.md`), `skills/catalog.json`, `.agents/skills.json`, and `test/skills-validation.test.js`.

## 14.27.0 (2026-12-12)

- RRDPLAT-178 consolidates `noisegatemusicstudio/code-quality` into `pamirascent/code-governance` as the single source of truth:
  - Migrates the 7 custom Semgrep rules (`rules/semgrep/`), default gate (`gates/default.json`), hash-locked Semgrep and yamllint requirements (`scanners/`), scanner documentation (`docs/eslint-adapter.md`, `docs/language-profiles.md`, `docs/scanner-licensing.md`, `docs/semgrep-partial-parsing.md`), `quality.ignore`, `quality-exceptions.json`, and the TypeScript scanner engine/CLI and test suite (`src/`, `tests/`, compiled via `tsconfig.scanner.json` into `dist/`).
  - Adds the canonical reusable `.github/workflows/quality-scan.yml` workflow pinned via `code-governance-ref`, incorporating the `#64` cache-correctness fixes (no npm cache leaking private packages, normalized whitespace-stripped scanner-list matching, zero-error `install.json` cache validation, Python-versioned Semgrep/yamllint venv cache keys, and public pnpm store caching) while preserving the `code-quality-results` artifact contract.
  - Exposes the scanner/import modules and `./ignore` subpath in `package.json` exports and aligns ESLint (`10.15.0`), `typescript-eslint` (`8.73.0`), and Prettier (`3.10.1`) pins. Guard: `test/quality-scan-workflow.test.js`, `test/package.test.js`, `dist/tests/*.test.js`.

## 14.26.0 (2026-12-12)

- RRDPLAT-530 keeps `hosted-merge-gate` repositories on fast Tier 1 `check:push` in `hooks/hosted-check.js` even when `.github/workflows/`, `.github/actions/`, or `.husky/` change (relying on server-side required `ci / ci`, Cloud CI full-suite auto-escalation, and scoped `.github/CODEOWNERS`), while preserving the `GATE_INPUTS` local full-suite fallback for direct `hosted-status-check` repositories without `"push-policy": "hosted-merge-gate"`, and records the rule in `skill/buildproveship-rules/references/owner-rules.md`. Guard: `test/hosted-check.test.js`.

## 14.25.0 (2026-12-12)

- RRDPLAT-531 optimizes reusable workflows and composite actions to reduce billed GitHub Actions minutes and adds permanent CI cost guardrails:
  - Updates `reusable-buildproveship-deploy.yml` (early AWS OIDC + ECR tag existence check before install/build, lockfile-keyed `pnpm`/`npm` + Playwright caches, immutable-ECR-compatible `docker buildx` inline registry caching, and merged `images` -> `deploy` job), switches `reusable-buildproveship-release.yml` to `ubuntu-24.04-arm`, and adds package/tool caches to `reusable-release-npm.yml`, `reusable-deploy-pages.yml`, `reusable-terraform.yml`, `release.yml`, `copilot-setup-steps.yml`, `templates/copilot-setup-steps.yml`, `.github/actions/install-gitleaks`, and `.github/actions/security-scan`, plus `concurrency` groups on `infra-drift.yml` and `secret-expiry.yml`.
  - Expands `scripts/check-workflow-cost.js` to enforce `pull_request` `concurrency` (`cancel-in-progress: true`), `ready_for_review` when draft-skipping, lockfile-only package-store cache keys (no `github.sha`/`github.run_id`), cached hosted `pnpm install`/`npm ci`, and no cross-org `secrets: inherit`.
  - Adds four warn-only `guardrails/ci-rules.js` rules (`workflow-missing-concurrency`, `workflow-cross-org-secrets-inherit`, `workflow-cache-key-sha`, `workflow-uncached-install`), updates `skill/buildproveship-rules/references/owner-rules.md` and `skill/buildproveship-code-quality/references/checks.md`, and guards everything via `test/thin-workflows.test.js`, `test/workflow-cost.test.js`, `test/ci-rules.test.js`, and `test/setup-scanner.test.js`.

## 14.24.0 (2026-12-12)

- RRDPLAT-509 updates shared agent templates, rules, skills (`buildproveship-code-quality`, `buildproveship-rules`), rollout check commands (`scripts/rollout-repos.json`), `docs/working-without-claude.md`, and `README.md` to reflect completed `pnpm` (`pnpm@12.28.0`) migration, shared pnpm store usage, APFS CoW warm worktrees, and explicit `pnpm run prepare` (`ignore-scripts=true`).

## 14.23.0 (2026-12-11)

- RRDPLAT-509 migrates `@pamirascent/code-governance` itself from `npm` to `pnpm` (`pnpm@12.28.0`), replacing `package-lock.json` with `pnpm-lock.yaml`, updating its scripts, `release.yml`, and `copilot-setup-steps.yml`, adding `pnpm` support to `reusable-deploy-pages.yml` and `reusable-buildproveship-deploy.yml`, and parsing multi-document pnpm v12 lockfiles in `guardrails/pnpm-lock-rules.js`.

## 14.22.0 (2026-12-11)

- RRDPLAT-530 adds 3-tier Cloud CI merge-proof verification and Tier 3 E2E release-gate workflow policy support:
  - Adds `hasPassedHostedCheck` and `verifyMergeProof` (`hooks/hosted-check.js`) plus `buildproveship-hooks merge-proof [sha]` (`hooks/cli.js`): on `hosted-merge-gate` repos with an enforced GitHub Actions status check on `main`, green Cloud CI (`ci / ci`) on the PR head SHA is authoritative merge proof without requiring `~/.cache/bps-prepush-passed`; local-only repos still verify `~/.cache/bps-prepush-passed`.
  - Updates `hooks/pre-push.js` to log when the fast Tier 1 `hosted-merge-gate` check runs and share `passedRecordPath` via `hooks/hosted-check.js`.
  - Updates `scripts/check-workflow-cost.js` so `e2e-release-gate.yml` is allowed a nightly `schedule` against `main` and release-tag/branch (`v*` / `release/*`) `push` triggers, while still rejecting E2E on `pull_request` or `push` to `main`.
  - Records the `RRDPLAT-530` 3-tier Cloud CI architecture in `skill/buildproveship-rules/references/owner-rules.md`, `skill/buildproveship-code-quality/SKILL.md`, `templates/AGENTS.md`, `templates/CLAUDE.md`, `docs/working-without-claude.md`, `README.md`, and `scripts/rollout-repos.json`. Guards: `test/hosted-check.test.js`, `test/hooks.test.js`, `test/workflow-cost.test.js`.

## 14.21.0 (2026-12-11)

- RRDPLAT-114 generalizes the hosted CI merge gate (`hooks/hosted-check.js`) beyond `buildproveship/buildproveship`:
  - Verifies GitHub Actions (`integration_id` / `app_id` `15368`) required status checks on `main` across repository rulesets, organization rulesets, and classic branch protection for any consumer repo opting in on protected `origin/main` (`buildproveship-hooks.hosted-status-check` + optional `"push-policy": "hosted-merge-gate"`).
  - Narrows `GATE_INPUTS` to `[".github/workflows", ".github/actions", ".husky"]` so ordinary dependency, lockfile, script, and tool-config edits stay on the fast `check:push` path when GitHub Actions runs those checks on the PR.
  - Adds `hostedMergeGate` rollout config support in `scripts/rollout.js` and `scripts/rollout-repos.json` (`buildproveship`), with generalized opt-in docs in `README.md`. Guard: `test/hosted-check.test.js`.

## 14.20.0 (2026-12-11)

- RRDPLAT-510 adds two-tier locking (`heavy` vs `light`) and a fair atomic FIFO wait queue to `hooks/check-lock.js`:
  - Separates heavy full-suite commands (`check`, `verify`, `verify-clean`, `test:coverage`, `test:e2e`, `guardrails`, `build`, full `lint`, `pre-push`, default 1 slot via `BPS_CHECK_LOCK_SLOTS` 1–4) from light checks (`format:check`, changed-file `buildproveship-hooks lint`, single-file tests/lint, `--static` guardrails, `--tier light`, `BPS_CHECK_LOCK_TIER=light`, default 3 slots via `BPS_CHECK_LOCK_LIGHT_SLOTS` 1–6) with `classifyCommandTier` and `resolveLockTier`.
  - Replaces 2-second polling races with an atomic file-based FIFO ticket queue (`<tierDir>.queue`) that auto-prunes dead PIDs and stale tickets and reports current holder(s), hold duration, and waiter queue position.
  - Hardens active locks with holder TTL (`BPS_CHECK_LOCK_MAX_HOLD_MS`, default 20 min heavy / 5 min light), owner-verified release, and `SIGINT`/`SIGTERM` cleanup for both active holds and queued waiters; adds hosted-merge-gate guidance to `buildproveship-hooks verify`. Guard: `test/check-lock.test.js`.

## 14.19.0 (2026-12-11)

- RRDPLAT-509 adds dual `npm` and `pnpm` support across shared hooks (`verify-clean`, `pre-push`, `verify`, `hosted-check`, `affected`, `lint`), guardrails (`dependency-source`, `unpublished-internal-dependency`, `check-runs-twice`, `build-prerequisite`), and `reusable-release-npm.yml` (`package-manager` input), moves `yaml` into runtime dependencies, and records the owner decision to migrate JS/TS repos to `pnpm` with warm worktrees (`owner-rules.md`).

## 14.18.1 (2026-12-11)

- RRDPLAT-114 supports a protected-main push policy for the BuildProveShip app.

## 14.18.0 (2026-12-10)

- RRDPLAT-481 extends the machine-wide check lock (`~/.cache/bps-check.lock`) and below-normal scheduling priority (`node:os` `setPriority`) to standalone heavy runners: adds `buildproveship-hooks run [--] <cmd> [args...]`, locks `verify-clean`, `lint`, and full `buildproveship-guardrails` (while leaving `--static` fast pre-commit checks unlocked), adds `withCheckLockAsync`, `runLocked`, `lowerPriority`, and `BPS_CHECK_LOCK_MAX_WAIT_MS` override, and exports `@pamirascent/code-governance/check-lock`. Guard: `test/check-lock.test.js`.

## 14.17.0 (2026-12-10)

- RRDPLAT-114 adds an opt-in quick pre-push path backed by a repository-required GitHub Actions check. The full local gate remains the default.

## 14.16.0 (2026-12-08)

- RRDPLAT-244 adds the opt-in `buildproveship-guardrails merge-duplication` command to check a GitHub pull request’s exact merge result.
- RRDPLAT-504 records the supervised agent coordination rule in the shared owner rules.

## 14.15.3 (2026-12-07)

- Owner rules, `platform-and-onboarding.md` (RRDSCRUM-963, Rahul, 2 Dec 2026): Google's onboarding versions win; the 45-second resend cooldown and the 15-minute lock are each one shared constant; Google's teal shades become named tokens; name-taken errors come from the server; Create project, workspace tabs and the 6-box code; contrast floors (3:1 borders and focus, 4.5:1 text) with original and adjusted token values recorded. Rules text only; no checker change. The 2 Dec "library variants" rule and its ESLint legacy gate (stale PR 194) are not carried over: the product removes legacy code instead of keeping it.

## 14.15.2 (2026-12-07)

- Owner rules, "Agents working together": work never depends on Claude; `docs/working-without-claude.md` says how any agent (Copilot, Codex/ChatGPT, local models) picks up work, checks, merges, checks the Dev keeper and asks for approvals; `AGENTS.md` links it and `.github/copilot-instructions.md` points to `AGENTS.md` (RRDPLAT-504, Rahul, 7 Dec 2026). Docs and rules text only; no checker change.
- `test/suppression-scan-cost.test.js` measures the fastest of three runs, with the same 5,000 ms limit: a single run on a busy Mac took 5.3 s for about 30 ms of work (RRDPLAT-505).

## 14.15.1 (2026-12-07)

- Owner rules, design.md "Website and signed-out pages": on the full product Sign in and Sign up carry a brand panel beside the form; the MVP feature set keeps the single form (RRDSCRUM-1175, Rahul, 7 Dec 2026). Rules text only; no checker change.

## 14.15.0 (2026-12-07)

- Renovate preset: a new code-governance release keeps the consumer's caret range (`^X.Y.Z`, `rangeStrategy: "bump"`) and a shared-workflow tag stays a tag (`pinDigests: false`) (RRDPLAT-483). The exact pin and SHA refs contradicted "published ^ versions only" and failed buildproveship's own guards, so every release PR needed hand edits. Guard: `scripts/check-renovate-policy.js` (`npm run renovate:check`).

## 14.14.0 (2026-12-06)

- Jira has one space per product (RRDPLAT-218, Rahul, 6 Dec 2026). The README ticket-heading guard (`readme-dated-history`) now also catches the new `BPS*` keys (`BPSDS`, `BPSRUN`, `BPSJIRA`, `BPSCOM`, `BPSCQ`, `BPSAPP`, `BPSVT`), not only `RRD*` ones. The owner rules' "Jira tickets" section names each product's space. Consumer counts: the new keys were created today, so no consumer README has a heading with one. Guard: `test/guardrails.test.js`.

## 14.13.0 (2026-12-06)

- `reusable-buildproveship-deploy.yml` checks the website's four public pages after every deploy (RRDSCRUM-1132, Rahul, 6 Dec 2026: fix the Sign in and Sign up bugs on UAT and add an after-deploy check). The new job `website` runs once the stack has started. It runs the app's own `npm run smoke:website` from the release tag against `BPS_PUBLIC_ORIGIN` in `STACK_ENV`, in a real browser, signed out, in Light and Dark. It checks the landing page, the sample proof, Sign in and Sign up: each heading, the brand mark and its contrast, no capability notice, and the 440px card headed in the website ink. UAT showed a full-width card, a grey heading and the workspace's notice above Sign in, and a deploy that ran out of disk kept serving the old page. A release tag from before the script (a rollback) skips with a notice. Callers: none to change; the job uses the existing source app secrets and `STACK_ENV`. Guard: `test/thin-workflows.test.js`.

## 14.12.0 (2026-12-06)

- One `npm run check` at a time per machine (RRDPLAT-211). Pre-push and `buildproveship-hooks verify` take a machine-wide lock (`~/.cache/bps-check.lock`); a second check waits (up to 90 min) and says what it waits for, a lock left by a process that is gone is taken over, and a check's own nested pushes do not wait on it. Several agent sessions checking at once had driven the owner's Mac to load 70, so pushes of sound code failed on test timeouts. Code-quality skill: agents run checks with `npx buildproveship-hooks verify`. Guard: `test/check-lock.test.js`.

## 14.11.0 (2026-12-06)

- `reusable-buildproveship-deploy.yml` checks the sign-in setup before it starts the stack (RRDPLAT-197, Rahul, 6 Dec 2026: every bug we hit must never reach him or a customer again). The new step "Check the sign-in setup" runs the caller's `scripts/check-sign-in-setup.sh` on `STACK_ENV`. That script confirms that the Cognito pool's token trigger adds the app's scopes for the app's own client, and the deploy stops when it doesn't. UAT's trigger had no client ID, so every sign-in ended in "We couldn't reach" after a correct password. Callers: add the script (continuous-deployment); the deploy role needs read-only `cognito-idp:DescribeUserPool` and `lambda:GetFunctionConfiguration` on the trigger (cloud-platform `modules/deploy-access`). Guard: `test/thin-workflows.test.js`.

## 14.10.0 (2026-12-05)

- `reusable-buildproveship-deploy.yml` places the hosted stack's three nonsecret settings files on the server: `central.json` and `tdm.json` from the caller's `buildproveship/hosted/settings/<environment>/`, and `features.json` from the app's `config/features.<environment>.json` at the release tag (sparse checkout with the source app token). The first UAT deploy of v0.1.0 stopped with "bind source path does not exist: /opt/buildproveship/config/central.json" (RRDPLAT-118). Callers: add the two files per environment. Guard: `test/thin-workflows.test.js`.

## 14.9.2 (2026-12-05)

- `reusable-buildproveship-deploy.yml`: wait for the server's deploy command by polling its status until it ends (up to its 900-second limit) instead of `aws ssm wait command-executed`, which gives up after about 100 seconds; the first UAT deploy of v0.1.0 failed with "Max attempts exceeded" while the stack was still starting (RRDPLAT-118). Guard: `test/thin-workflows.test.js`.

## 14.9.1 (2026-12-05)

- `reusable-buildproveship-deploy.yml`: run the app's provenance script from `.build/portal/apps/local-stack/provenance.js`, where it has been built since the portal program's root became the repository root (RRDSCRUM-936). The first UAT deploy of v0.1.0 failed with "Cannot find module .build/portal/local-stack/provenance.js" (RRDPLAT-118). Guard: `test/thin-workflows.test.js` requires the path the app's own Dockerfile uses.

## Unreleased

- New `reusable-buildproveship-release.yml` (RRDPLAT-40, Rahul, 5 Dec 2026: no manual release steps, and agents may not push tags): a merge to main that raises the app's `package.json` version to an untagged X.Y.Z (never 0.0.0) tags `vX.Y.Z` on that commit with the run's own token, then starts continuous-deployment's `buildproveship-deploy.yml` for UAT at that tag with a GitHub App token limited to Actions on continuous-deployment. Production is never started from here. Caller: `templates/workflows/buildproveship-release.yml`, with repository secrets `DEPLOY_APP_ID` and `DEPLOY_APP_PRIVATE_KEY`. Guard: `test/buildproveship-release.test.js`.
- `reusable-terraform.yml`: a safe UAT plan applies with no tap (RRDPLAT-194, Rahul, 5 Dec 2026: automate the release path like customers' Ship). On `apply` with changes, the new step "Safe to apply without the owner" runs the caller's `scripts/terraform-plan-risk.sh` on `terraform show -json`; exit 0 (a UAT root, no delete or replace, nothing security-sensitive or costly) applies the plan in the same run and opens no issue. Any other exit, an error included, opens the approval issue as before, now headed with the script's reasons. A script decides, never AI. Callers: add `scripts/terraform-plan-risk.sh` (continuous-deployment). Guard: `test/thin-workflows.test.js`.
- Agents push and merge their own PRs (RRDPLAT-191, Rahul, 5 Dec 2026): `AGENTS.md` and `CLAUDE.md` say an agent pushes its own branch and merges its own PR once pre-push `npm run check` passed, never with `--admin`, never to `main`, never with secrets or a local `terraform apply`/`destroy`; the human gate stays only for Prod deploys and Terraform applies, which an agent never approves.
- Renovate preset (`default.json`): a new `@pamirascent/code-governance` package or shared-workflow tag opens its pin PR in each consumer as soon as it is released, majors included, in the group "code-governance release"; never automerged (RRDPLAT-40, Rahul, 5 Dec 2026). Guard: `scripts/check-renovate-policy.js` (`npm run renovate:check`).
- `release.yml` tags and publishes this package by itself (RRDPLAT-40, Rahul, 5 Dec 2026: automate the release path, no hand-pushed tags). It runs when a merge to `main` changes `package.json`; a short `version` job stops when `vX.Y.Z` is already tagged, otherwise `publish` runs the checks, creates the tag on the merged commit with the built-in token, then attests, attaches and publishes. "Run workflow" on `main` retries a failed release. Guard: `test/release-auto-tag.test.js`.

## 14.7.0 (2026-12-05)

- `reusable-terraform.yml`: an apply no longer waits on a runner for the owner (RRDPLAT-118, Rahul, 5 Dec 2026, after two 30-minute approval windows for the UAT server passed unseen). `apply` plans, opens an approval issue with the plan and its digest through the caller's `scripts/terraform-approval.sh`, and ends; with no changes it opens nothing. The owner's own `approve` comment on that issue starts the caller again (`issue_comment`), and the new action `approved` reads the request from the issue, plans again and applies only if the new plan's digest equals the approved one; otherwise it closes the issue and asks for a new apply. Comments posted through a GitHub App (an AI agent acting for the owner) do not count. There is no time limit, the job timeout drops from 55 to 25 minutes, the plan file is still never stored, and concurrency is per root at job level. Callers: copy the new `issue_comment` trigger, job `if:` and `approval_issue` input from `templates/workflows/terraform.yml`, and add `scripts/terraform-approval.sh` (continuous-deployment). Guard: `test/thin-workflows.test.js`.

## 14.6.0 (2026-12-05)

- `reusable-buildproveship-deploy.yml` builds the app images natively on an ARM and an x86 runner and joins them under the version tag (RRDPLAT-118, owner, 4 Dec 2026: the server is whichever of t4g ARM or t3a x86 AWS has capacity for, after AWS refused t4g.micro in Mumbai from 30 Nov to 4 Dec). A version already pushed for one architecture only is refused: release a new version. The deploy job now needs the new `images` job. Guard: `test/thin-workflows.test.js`.
- Caller templates pass each secret by name instead of `secrets: inherit`, which passes nothing to a reusable workflow in another organization (4 Dec 2026: the UAT Terraform run got an empty `SOURCE_APP_ID`). Callers: copy the `secrets:` block from `templates/workflows/`. Guard: `test/thin-workflows.test.js`.
- `insights.md` (RRDSCRUM-1044, owner, 3 and 4 Dec 2026): live dashboards stay on AWS with a memory-capped refresh worker and precomputed snapshots; share links are one generic service by target kind; one core engine with a generic records table serves our release reporting and anyone on the internet; users make their own draft KPIs (structured settings, never SQL) and approval is only needed to share or publish; free plans have limits; creating a dashboard is generic, with ERP field matching and KPI packs only optional starting points; invoice-count v1 approved (RRDSCRUM-1050); the builder is a general BI builder, proved first on our own Test Management data, with ERP templates later. The 25 Nov line "a dashboard is approved only when every KPI it uses is approved" is replaced.
- `reusable-buildproveship-deploy.yml` deploys the caller's one hosted stack, `buildproveship/hosted/`, to UAT and Production alike (RRDPLAT-11, owner, 2 Dec 2026: get onboarding to Production); only `STACK_ENV` and the profiles differ. Callers rename `buildproveship/uat/` to `buildproveship/hosted/` when they adopt this release.
- Stale guards removed (RRDSCRUM-1039, owner, 2 Dec 2026: get rid of stale tests). `reusable-ci.yml` is gone (14.0.0) and no repo calls it, so the `check-runs-twice` branch for a pull-request workflow beside it and the `cache-not-restored` rule could never fire; both go with their tests. `check-runs-twice` still fails a script that lists the same `npm run` step twice. A narrower rule: no consumer allowlists `cache-not-restored`.
- `design.md` (RRDSCRUM-989 to 993, owner, 2 Dec 2026: Google's target mockups of the Test Management screens win, and no earlier pattern is deleted; where a target differs from an older line, the line names Google's form as the default and keeps the older one as an allowed variant): fields draw a 3:1 border and fill and file choice uses `FileDrop`; a create page has a back link, state pill, header actions, a progress strip and two cards; a list loads on open, a failed load shows a notice row with Retry above the list (its empty state may stay), and 403, 404 and server failures have their own messages; a drop zone's sentence may carry "browse files"; one primary per flow, with Cancel at the top plus Close in the footer allowed; no control for a switched-off feature, and the bulk bar stays visible with disabled actions and a helper line; alternative ways to add test cases are one tab row of cards; a "?" help button opens its section's explanation; "Execution requirements" may sit at the bottom of "Review this version"; status colours may mark a drop zone's plain facts; customer copy avoids UUID, alias, obsolete, read-only and Unexecuted, says "test case", and buttons are sentence case. Gates in buildproveship #929, #932, #935.
- `design-studio.md` (RRDSCRUM-995, owner, 2 Dec 2026): customers build from the component library first, AI second; the library grows through ui-web only.
- A release never goes backwards (RRDPLAT-190, after the 2 Dec 2026 v14.5.0 tag was pushed after v14.5.1; npm refused it, but a GitHub Release was already attached). pre-push refuses a release tag when a newer stable release of the same package is already tagged on the remote (`newerReleaseTag` in `hooks/branch-name.js`), and `release.yml` and `reusable-release-npm.yml` fail in "The tag is the newest release" before anything is attested, attached or published. Tests: `test/branch-name.test.js`, `test/hooks.test.js`, `test/thin-workflows.test.js`.
- `design.md` States and forms: an error marks only the field it is about and names it with `aria-describedby` (gate `invalid-without-its-error`); Dev's 123456 resets any address (RRDSCRUM-963).

## 14.5.1 (2026-12-02)

Rules only. Patch release: no ESLint rule and no new error-level guardrails rule.

Design rules from the Google AI Mode review of every Dev screen in Dark mode (RRDSCRUM-964 to 979):

- `design.md` Shell and components: one shared top bar on every signed-in page; menus anchored to their trigger with borderless status tags; menu triggers are buttons, the Account menu says who is signed in and no two items differ only by a qualifier (the Account menu splits "Settings" into Appearance and Project access, owner decision); selected segments stand out 3:1 from their track; read-only settings are a label/value list with no primary.
- `design.md` Words: one word per thing (the nav's word), no implementation words in customer copy, no heading that promises what the page cannot do.
- `design.md` Say it once: a shared explanation lives on one page; disclosures are quiet toggles, never brand-colour bars; no box inside a box.
- `design.md` States and forms: a blocked state says why once with one next step; an empty list keeps its columns and filter row.
- `design.md` Account screens: no focus ring on a heading focused by code, sibling actions never touch, a code step shows the field at once, and the account-card gates cover every account card the app renders.
- `design.md` Navigation: a page heading equals its nav label.
- Consumers: `npx buildproveship-guardrails sync` after upgrading.

## 14.5.0 (2026-12-02)

Trunk-based development in every repo (RRDPLAT-190). Minor release: no ESLint rule and no new error-level guardrails rule. Consumers: upgrade, then `npx buildproveship-guardrails sync` so CLAUDE.md, AGENTS.md and the Copilot instructions carry the trunk-based line.

- `reusable-buildproveship-deploy.yml` (RRDPLAT-190, owner, 2 Dec 2026): UAT and Production deploy a release tag on `main` (`version: v1.4.0`) instead of a bare commit (`ref`). The run checks out `refs/tags/<version>`, checks the tagged commit is on `main`, and tags the images with the version, so promoting to Production reuses exactly what UAT ran. Callers: rename the `ref` input to `version` (template `templates/workflows/buildproveship-deploy.yml`). Guard: `test/thin-workflows.test.js`.
- Trunk-based development (RRDPLAT-190, owner, 2 Dec 2026). pre-push now refuses: any pushed branch not named after its Jira ticket (branches pushed before RRDPLAT-181 are no longer let through; deleting them still works), environment and release branches (`dev`, `uat`, `prod`, `develop`, `staging`, `release/*`...) with a trunk-based message, a branch that carries a commit older than 7 days (bots exempt), a tag that is not `vX.Y.Z` or `<package>@X.Y.Z`, a release tag on a commit that is not on `origin/main`, and moving or deleting a release tag. `owner-rules.md` has a "Branching and releases" section, and the shared "Git hooks are the gate" block in CLAUDE.md, AGENTS.md and the Copilot instructions says so, so `skill-drift` warns until each repo syncs. Tests: `test/hooks.test.js`, `test/branch-name.test.js`.
- `design-studio.md` (RRDSCRUM-980, owner, 2 Dec 2026): the design quality loop for customer screens (rule checks with fixes before approval, AI second opinion with a target mockup, variants side by side, learned workspace rules); a customer's learned rules stay in their workspace and owner rules are global; the second opinion and variants run on Bedrock (Sonnet 5.5 review, Nova Pro variants), provider kept swappable.

## 14.4.2 (2026-12-02)

Rules and the Renovate preset only. Patch release: no ESLint rule and no new error-level guardrails rule.

- Renovate (RRDPLAT-189, owner, 2 Dec 2026): security fixes open weekly (Monday), other updates stay monthly, and nothing automerges. `default.json` sets `vulnerabilityAlerts.schedule` and `automerge: false`; guard `test/package.test.js`. The shared "Git hooks are the gate" block says so, so `skill-drift` warns until each repo syncs.
- `owner-rules.md` (RRDPLAT-188, owner, 2 Dec 2026): Dev runs on any machine with Docker (macOS, Linux, Windows through WSL), with `BPS_` settings that have documented defaults; deploys unchanged.
- `buildproveship-code-quality` SKILL.md: three smell → fix rows (Dev-only imports and boundary baselines, deleting a stacked PR's base branch, Mac-only Dev launch paths), and no new `RR_` setting (RRDSCRUM-938, RRDSCRUM-944, RRDPLAT-188).

Design rules from the owner's onboarding fix list and the landing-page review (RRDSCRUM-961, 962, 963):

- `buildproveship-rules` SKILL.md: load the owner, design and product rules before any screen, mockup, canvas or copy, also outside a repo, and name them in the reply or PR.
- `design.md`: no uppercase eyebrows, no Draft banners, no invented prices or limits, unique step labels, live products carry the weight, repeated lists from one source, no empty segmented-control track, nothing above the account card, no onboarding stepper on recovery screens, one current Dev pill, example placeholders, a live 12-character meter, Sign in offered once, account forms from the account card pattern, arrowed onboarding primaries, one repeated call to action allowed on marketing pages only, "We couldn't reach" only for failed requests, screens published to Design Studio from code, every design through the agent gate, and the owner's 2 Dec rule that every flaw found gets a rule and a check.
- `platform-and-onboarding.md`: the owner's 2 Dec onboarding decision.
- `owner-rules.md`: E2E scenarios are written and approved in Test Management before any step code (owner, 2 Dec 2026).
- Consumers: `npx buildproveship-guardrails sync` after upgrading.

## 14.4.1 (2026-12-02)

The reusable npm release works on private repos again (RRDPLAT-187). Patch release: no ESLint rule and no new error-level guardrails rule.

- `reusable-release-npm.yml`: "The released commit must be on main" no longer runs `git fetch origin main`. The checkout keeps no credentials, so on a private repo that fetch failed ("could not read Username") and stopped test-management's v5.0.0 release before anything was published. The step now checks against the `refs/remotes/origin/main` that the `fetch-depth: 0` checkout already wrote.
- Guard: `test/checkout-credentials.test.js` fails any workflow or template step that runs a git network command after a `persist-credentials: false` checkout without the token header. The skill's smell table has the lesson.
- Callers: move `uses: pamirascent/code-governance/.github/workflows/reusable-release-npm.yml@v14.4.1`.

## 14.4.0 (2026-12-02)

The `releaseready-code-quality` alias is gone (RRDSCRUM-944, Design Studio audit items 3 and 4). Routine release: no ESLint rule and no new
error-level guardrails rule.

- `buildproveship-guardrails sync` no longer writes `.claude/skills/releaseready-code-quality/SKILL.md`; it removes it with the old `skills/` copy.
- `skill-drift` reports either leftover path. Run `npx buildproveship-guardrails sync` after upgrading.
- Guard: `test/guardrails.test.js` "skill rename" proves sync removes both and skill-drift reports each one left over.

## 14.3.0 (2026-12-01)

The deploy workflows move here, so continuous-deployment keeps only thin callers (owner ruling, 1 Dec 2026, RRDPLAT-187; stacked on 14.2.0).
Routine release: no ESLint rule and no error-level guardrails rule.

- `reusable-buildproveship-deploy.yml` (the BuildProveShip build and server deploy): inputs `environment` (uat or production) and `ref` (full SHA);
  both jobs run in the GitHub environment, so the owner approves each deploy; AWS through the environment's OIDC role.
- `reusable-terraform.yml` (plan or apply one cloud-platform root): inputs `root`, `action`, `ref`, `app_ref`, `tfvars`; the job runs in the
  environment its root names, and the owner approves the plan through `scripts/owner-approval.sh` before an apply.
- `reusable-production-users.yml` (manage Production sign-in accounts): inputs `action` and `email`; runs in the `production` environment.
- `reusable-attested-publish.yml` (package-publisher's attested re-publish): downloads a release tarball from a source repo, verifies its build attestation
  (signer workflow and tag), checks the package name and version against the tag, then publishes it to GitHub Packages with the built-in token. Inputs: `tag`,
  `source-repo`, `tarball-pattern`, `package-name`, `signer-workflow`, `runner`, `timeout-minutes`, `node-version`, `registry-scope`. Same steps as the old
  `publish.yml`; like it, no GitHub environment.
- Every job, `environment:`, OIDC step, concurrency group, check and step is moved unchanged, with `workflow_dispatch` inputs turned into `workflow_call`
  inputs. `actions/checkout` without `repository:` checks out the caller, so the caller's `scripts/` and `buildproveship/<environment>/` keep working.
  One addition each, because a reusable workflow can be called with any value: the deploy checks `environment` is uat or production, terraform checks
  `action` is plan or apply, and production-users checks `action` is one of its five.
- Every job in these four workflows runs on GitHub-hosted `ubuntu-24.04-arm` (owner, 1 Dec 2026): no step needs x86 (images are built for
  `linux/arm64`, and `install-terraform.sh` picks the Arm build). `check-workflow-cost` allows exactly that label through `approvedHostedRunners`, with
  its reason; other Arm labels are still reported as costly.
- Caller templates `templates/workflows/buildproveship-deploy.yml`, `terraform.yml`, `production-users.yml` and `attested-publish.yml` (they keep the `workflow_dispatch` form,
  grant the job its permissions and pass `secrets: inherit`).
- Tests in `test/thin-workflows.test.js`: the templates are thin callers, every reusable deploy job runs in an environment, permissions and concurrency are kept,
  and each caller passes exactly the reusable workflow's inputs.

## 14.2.0 (2026-12-01)

Repos keep only thin callers of governance reusable workflows (owner CI decision and ruling, 1 Dec 2026, RRDPLAT-187; stacked on 14.1.0).
Routine release: no ESLint rule and no error-level guardrails rule. The new `thin-workflows` rule is warn-only (see below).

- `reusable-release-npm.yml`: publishes npm packages to GitHub Packages. The job runs in the `release` environment (the owner approves), on
  `ubuntu-24.04`, and runs install, optional setup and build, the check command (`npm run check`), an optional packed-consumer e2e and
  then the publish command. Inputs: `runner`, `timeout-minutes`, `node-version-file`, `registry-scope`, `install-command`, `setup-command`,
  `build-command`, `check-command`, `e2e-command`, `publish-command`, `tag-prefix` (empty for Changesets), `must-be-on-main`, `push-tags`.
- `reusable-deploy-pages.yml`: builds a static site and deploys it to a Cloudflare Pages project (the coming-soon site). Inputs:
  `project-name`, `directory`, `ref`, `branch`, `create-project`, `noindex`, `runner`, `timeout-minutes`, `node-version-file`,
  `registry-scope`, `install-command`, `build-command`, `check-command`; secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
  (callers pass `secrets: inherit`).
- Thin caller templates `templates/workflows/release-npm.yml` and `deploy-pages.yml`, pinned to `@<sha>`.
- `secret-expiry.yml` and `infra-drift.yml` stay local to this repo: they read this repo's registry and Terraform and no other repo needs them.
- Guard: guardrails rule `thin-workflows` reports a consumer `.github/workflows/*.yml` job that has `steps:` or calls anything other than
  `pamirascent/code-governance/.github/workflows/...`. Allowed: this repo and `copilot-setup-steps.yml` (GitHub requires its steps).
  Warn-only in this release because the consumers still have workflows with steps; it becomes an error in a later stricter-rules
  release (a major) with the consumer counts, once they have migrated. Tests: `test/thin-workflows.test.js`.

## 14.1.0 (2026-12-01)

The git hooks are the gate and agents cannot skip them (owner CI decision, 1 Dec 2026, RRDPLAT-187; stacked on 14.0.0).
Routine release: no ESLint rule, no new error-level guardrails rule. The new `skill-drift` checks are warn-only (see below).

- pre-push appends each commit that passed `npm run check` to `~/.cache/bps-prepush-passed` (one SHA per line;
  `BPS_PREPUSH_PASSED_FILE` overrides it). With no pull-request CI, a local merge guard can allow a PR only when its
  head SHA is listed there.

- `pre-push` now runs the repo's `npm run check` after the branch checks (not `main`, Jira branch name, rebased on
  `origin/main`, clean tree, the checked-out commit). It no longer runs `typecheck` / `test:affected` separately and no longer
  skips docs-only changes. A repo with no `check` script fails the push with a clear message. `pre-commit` runs lint-staged
  with Prettier and ESLint `--cache` (in `.cache/`, which a repo adds to `.gitignore`) on the staged files, then guardrails
  and gitleaks. `commit-msg` is unchanged. `hooks/paths.js` is removed.
- A repo extends a hook with `"buildproveship-hooks": { "pre-push": ["cmd"], "pre-commit": ["cmd"] }` in `package.json`
  (shell commands run first, in order). A custom `.husky/<hook>` that still calls the shared hook is now accepted by
  `install`, so `npm run prepare` creates `.husky/_` in every fresh worktree; one that skips it is still refused, and the
  message names the config key.
- No-bypass block: `hooks/no-bypass.js` (a Claude Code `PreToolUse` hook for Bash) and `templates/claude-settings.json`.
  It refuses `--no-verify`, `git commit -n` (including `-an`, `-nm` and `bash -c "..."`), `HUSKY=0` and any
  `core.hooksPath` override. `npx buildproveship-guardrails sync` writes `.claude/hooks/no-bypass.js`, merges the hook into
  `.claude/settings.json` (other settings kept) and adds the "Git hooks are the gate (all agents)" section to `AGENTS.md`
  and `CLAUDE.md` (Codex reads AGENTS.md). `rollout.js` lists the sync as an action and its AGENTS.md note is updated.
- Merge rule, in the skill and every template: merge your own PR only after pre-push `npm run check` passed on the branch
  head you are merging; hold it with `do-not-merge` until then; history-preserving moves use a merge commit
  (`needs-merge-commit`).
- Renovate preset: monthly (before 6am on the first day of the month), non-major updates grouped, action digests pinned,
  automerge off everywhere (the design-system rule no longer automerges or runs at any time; security alerts keep their
  own schedule). Check each Renovate PR out on the Mac and run `npm run check` before merging.
- `skill-drift` now also reports (as a warning, never a failure) a missing or different `.claude/hooks/no-bypass.js`, a
  `.claude/settings.json` without the hook, and a missing rule section. It becomes an error in a later stricter-rules
  release, after consumers have synced. Run `npx buildproveship-guardrails sync` after upgrading.

## 14.0.0 (2026-12-01)

The shared pull-request CI is removed (owner CI decision, 1 Dec 2026, RRDPLAT-187): the owner is the only developer, so
the pre-push hook on the Mac is the gate and nothing runs on a pull request. No new ESLint or guardrails rule.

Removed (breaking for callers that move to this tag):

- `.github/workflows/reusable-ci.yml` and its `ci / ci` check, `route-runner.yml` and the `route` job, the runner-router
  GitHub App secret inputs (`runner-router-client-id`, `runner-router-private-key`), the `runner`, `local-runner`,
  `spot-runner` and `full-suite-paths` inputs and the `-paused` label convention.
- `reusable-branch-name.yml`, `classify-changes.yml` and `templates/workflows/pr.yml` (the caller template), with the
  tests and docs that only covered them (`docs/ci-classification.md`, `docs/ci-budget-bypass.md`). This repo's own `pr.yml`
  is gone too; `release.yml` still runs `npm run release:check && npm run check` before it publishes.
- `RUNNER_ROUTER_PRIVATE_KEY` from the secret-expiry registry. `rollout` no longer writes `pr.yml` into repos and its
  AGENTS.md note and PR text say the gate is pre-push.
- The skill, `AGENTS.md`/`CLAUDE.md` text and templates now say the gate is the pre-push check, merge once it has passed.
  Run `npx buildproveship-guardrails sync` after upgrading.

Migration for callers: callers pin `reusable-ci.yml` by SHA, so nothing breaks until they change. Delete the repo's
`.github/workflows/pr.yml` (and any job that calls `reusable-ci.yml`, `reusable-branch-name.yml` or `route-runner.yml`),
including the `secrets:` block with `runner-router-*` and any `runner`, `local-runner`, `spot-runner` or
`full-suite-paths` input; separate PRs do this per repo. Remove `ci` as a required check in the repo's ruleset in the same
step. Kept: `release.yml`, `reusable-nightly.yml` (manual E2E), `copilot-setup-steps.yml`, `secret-expiry.yml`,
`infra-drift.yml`, and the `install-gitleaks` and `security-scan` actions. The AWS spot runner's Terraform in
`infra/ci-runners` is still here: run `terraform destroy` there, then remove the folder and `infra-drift.yml`.

## 13.4.1 (2026-12-01)

Guardrails memory fix (RRDSCRUM-948). Same findings; no new rule.

- `suppression-without-reason` / `argv-index` parse only files that contain `eslint-disable`, `@ts-ignore` or
  `@ts-expect-error`, and find each line number from one line index per file instead of copying the file up to every
  comment once per directive. On buildproveship (2,845 files, 64 with a directive) the rule fell from 8.5 s to 0.5 s and
  the guardrails peak from 456-1500 MB (varying with GC timing) to about 335 MB, under its 1,000 MB budget.
- One shared `lineLocator` in `guardrails/syntax.js` replaces the four copies of "slice and count newlines".
- `test/suppression-scan-cost.test.js` fails if the rule parses directive-free files or goes quadratic again.

## 13.4.0 (2026-12-01)

The owner's guiding principles, written once (owner, 1 Dec 2026, RRDSCRUM-929). No new ESLint or guardrails rule.

- `buildproveship-code-quality` skill: a new "Guiding principles" section above the rules: one source of truth, maximum
  reuse, no custom code where official guidance exists, no anti-patterns, and rename ReleaseReady/RR to
  BuildProveShip/BPS in every file a change touches. Run `npx buildproveship-guardrails sync` after upgrading.
- `templates/CLAUDE.md` and `templates/AGENTS.md`: one line in "Code quality" pointing to the principles.

## 13.3.0 (2026-11-30)

Main always builds: branches are named after their Jira ticket (owner rule, 30 Nov 2026, RRDPLAT-181). No new ESLint or
guardrails rule.

- `pre-push` refuses a new branch not named `feature|bugfix|hotfix/<KEY>-<number>[-<slug>]`, for example
  `feature/RRDSCRUM-99-demo`. A branch already on the remote is not checked, so existing work keeps pushing.
- `reusable-ci.yml` checks the pull request's branch name as the first step of `ci`; new `reusable-branch-name.yml`
  runs the same step for repos without the Node CI (make the repo's `ci` job need it); this repo's `pr.yml` runs it in `ci`. Pull requests opened before
  2026-11-30T16:00:00Z (midnight 1 Dec, Hong Kong) keep their names with a warning; `renovate/` and `dependabot/` are
  exempt; merge-queue and push runs are not checked.
- `rollout` opens its pull requests from `feature/RRDPLAT-105-…` and `feature/RRDPLAT-103-…`.
- Skill rule 7 and the AGENTS template: Jira branch names, merge through the merge queue with no bypass, and a new check
  fixes every existing violation in the same PR.
- Removed two empty files committed by accident in a local nvm directory.

## 13.2.0 (2026-11-30)

E2E runs only by hand, during testing cycles and for E2E tickets (owner rule, 30 Nov 2026). No new consumer rule.

- `reusable-nightly.yml` and `templates/workflows/nightly.yml` take `workflow_dispatch` only; a caller that still schedules
  it gets a skipped job. Remove the `schedule` from your copy.
- `check-workflow-cost` (this repo's own workflows) fails a `schedule` trigger that is not on its allowlist with a reason
  (`secret-expiry.yml`, `infra-drift.yml`) and an E2E workflow on `push` or `pull_request`.
- Owner rule text and a code-quality skill row; README updated.

## 13.1.0 (2026-11-30)

CI audit items (RRDPLAT-136); no new error-level rules.

- `reusable-ci.yml`: `timeout-minutes` input (default 20); lint, tsc and Prettier caches saved under a run-scoped key and restored from the newest.
- Renovate preset: `rebaseWhen: conflicted`; digest pins grouped into one weekly PR.
- `infra/ci-runners`: `max_runners` may be up to 4 (owner approved; default stays 2); `infra-drift.yml` also compares `RUNNERS_MAXIMUM_COUNT`.
- `pr.yml`: a pull request that changes the version runs `release:check`.
- Skill rows for one push after `verify:local`, runner limits, cache freshness.

## 13.0.0 (2026-11-30)

Lint and guard failures are caught at commit time, not in CI (RRDPLAT-180, the 30 Nov 2026 repeat failures).

- New error-level guardrail `diff-without-merge-base`: a `git diff` of main against `HEAD` with two dots or as two
  refs counts main's newer commits as the branch's changes (on 30 Nov most buildproveship pull requests ran all 665
  tests because of it). Use `main...HEAD`. `git log A..B` is not flagged.
- `buildproveship-hooks pre-commit` now runs `buildproveship-guardrails --static` after lint-staged and fails on
  findings about the staged files (a long literal written twice, an old brand name, a merge-base-less diff), so they
  are fixed before the commit exists. Findings already on main in untouched files do not block.
- `buildproveship-guardrails --only <file>` (repeatable) reports only findings about those files.
- `buildproveship-hooks pre-push` lists changed files from the merge base.
- `buildproveship-code-quality` skill rule 12, "Pass lint and the guards the first time", and a done-checkbox for it.

## 12.1.0 (2026-11-30)

Whole-suite pull requests wait for a Mac (owner decision, 30 Nov 2026). No rule changes.

- `reusable-ci.yml` and `route-runner.yml` take an optional `full-suite-paths` regex. When a pull request changes a
  matching file, `auto` routes to the local runner whenever one is online and not paused, even if it is busy, because a
  2 vCPU spot runner cannot finish a whole test suite inside the 20-minute limit. With no Mac online it routes as before.
- The route job reads the runner list once and needs `pull-requests: read` (callers already grant it).

## 12.0.0 (2026-11-30)

New error-level guardrails (RRDPLAT-136), measured against every consumer in PR 142. Fix the findings in the same PR that moves to this version.

- `bare-get-by-label`: `getByLabel` for Password, Email or Name needs `{ exact: true }`.
- `test-concurrency`: a `node --test` script over several files must set `--test-concurrency`.
- `cache-not-restored`: a `--cache-location` must be `.cache/eslint`, `.cache/tsc`, `.cache/prettier` or listed in the caller's `cache-paths`; the shared `reusable-ci.yml` now restores `.cache/prettier`.
- `infra-drift.yml`: weekly check that the live ci-spot Lambda `INSTANCE_TYPES` matches `infra/ci-runners/variables.tf`.

## 11.1.0 (2026-11-30)

Guards so the same mistakes are not repeated (RRDPLAT-136). No consumer-facing rule changes.

- `release.yml` fails the release when the published package page is not public (a private package gives every consumer a 403).
- Tests: retired package and repo names, `package.json` and `release-plan.json` versions must match, `node --test` must set
  `--test-concurrency`, and every `--cache-location` must be restored by `reusable-ci.yml`.
- `buildproveship-code-quality` skill: rows for publish visibility, names from the current `package.json`, one rules repo,
  `terraform apply` plus a live check for `infra/` changes, `getByLabel` with `{ exact: true }`, and slow-CI settings.

## 11.0.0 (2026-11-30)

Breaking: the package is renamed from `@buildproveship/config` to `@pamirascent/code-governance`, matching this repository.
Nothing else changes: same rules, exports and binaries (`buildproveship-guardrails`, `buildproveship-hooks`).

- Consumers: change the dependency name, add `@pamirascent:registry=https://npm.pkg.github.com` to `.npmrc`, and replace
  `@buildproveship/config/...` with `@pamirascent/code-governance/...` in imports, tsconfig `extends` and docs.
  `@buildproveship/config` stops at 10.1.0.
- Publishing: `release.yml` publishes with this repo's own `GITHUB_TOKEN` (`packages: write`) after attesting the tarball.
  `buildproveship/package-publisher`, the relay GitHub App and `RELEASE_RELAY_PRIVATE_KEY` are no longer used.
- Reusable workflow, action and Renovate preset references use `pamirascent/code-governance` (the old
  `buildproveship/config` URL redirects here).

## 10.1.0 (2026-11-30)

- `@buildproveship/config/lint` exports `filesToLint(root, env, files)`, `lintScope`, `lintTargets` and `CACHE_LOCATION`,
  so a repo that runs ESLint itself (one process per TypeScript program) gets the same cached, changed-files-on-a-pull-request
  scope as `buildproveship-hooks lint` without copying it (RRDPLAT-170).
- `hand-written-xml-parser` no longer tests lines over 2,000 characters: its pattern backtracked on a 1.5 MB generated
  line and a guardrails run on buildproveship hung for minutes (RRDPLAT-169). Findings do not change for real source.

## 10.0.0 (2026-11-30)

Breaking: three new error-level guardrails rules. Adopting repos fix the findings or allowlist them with a reason;
counts per repo are in the release PR (RRDPLAT-169 to 173, CI time and memory).

- Guardrails `tsconfig-copies-base` (every tsconfig extends `@buildproveship/config/tsconfig.json`), `eslint-many-projects`
  (one TypeScript program for lint) and `check-runs-twice` (each check runs once per pull request).
- `buildproveship-hooks lint`: cached ESLint; a pull request lints only changed files, main, merge queue and nightly
  lint everything. `buildproveship-hooks affected` and the `@buildproveship/config/affected` export: tests and tsconfig
  projects a change can reach through imports.
- The shared `ci` job restores `.cache/eslint` and `.cache/tsc`, keyed on the lockfile, the lint and tsconfig files and
  the Node version.

- knip runs with `KNIP_DISABLE_RAW_TRANSFER=1` (set by `buildproveship-guardrails` and by the shared `ci` job): its
  raw-transfer buffer needs about 6 GiB of virtual memory and a 4 GB runner refused it ("Array buffer allocation
  failed"). The findings are the same (RRDPLAT-164).

## 9.0.0 (2026-11-29)

Breaking: six new error-level guardrails rules and one new ESLint rule (two in the React preset). Adopting repos fix
the findings or allowlist them with a reason; counts per repo are in the release PR (RRDPLAT-165).

The prevention proposals from the 28 Nov 2026 frontend-ui review (46 findings, RRDSCRUM-734), shared by every repo and
agent:

- Guardrails `check-mode-untested` (a `--check` script that writes, with no test running it in check mode),
  `unrun-test-file` (a test file no runner picks up), `build-prerequisite` (a test or preview script over build output
  that never builds), `duplicated-long-literal` (a string over 80 characters written twice), `broken-markdown-link`
  (moved from frontend-ui's own test) and `doc-version-mismatch` (a Markdown version that disagrees with package.json).
- ESLint `no-restricted-syntax`: `key in object` with a non-literal key (use `Object.hasOwn` or a `Map`); in the React
  preset also a fixed `className`, `style` or `aria-*` id after a JSX spread. Exported as `ownKeySyntax` and
  `callerPropSyntax` so a repo that sets its own `no-restricted-syntax` can keep them.
- Skill `buildproveship-code-quality` rule 11 ("prove what the code claims, and that each check can fail") with the
  classes no tool can catch: plan then write, collision checks, renames across representations, unavailable state
  per input type, keyboard order, readiness waits, mirrored CLIs, vacuous "no X" assertions, zoom emulation, media
  types, generated values and monotonic baselines; five Smell → fix rows.

- Skill `buildproveship-code-quality` rule 10 and five Smell → fix rows: keep CI memory measured, bounded and free of
  repeated work (one tsconfig per file, lint one program per process, type-check each program once per run, generated
  code as `.js` + `.d.ts`, a per-step memory budget instead of a bigger runner or heap flag). From the buildproveship
  CI memory audit, 29 Nov 2026 (RRDPLAT-144..149); the shared checker rules follow in RRDPLAT-150.
- `ci` fails fast when the runner has less than `min-memory-gb` (default 7, so 8 GB boxes pass and 4 GB boxes fail) of memory, naming the runner, so an undersized
  box no longer produces killed ESLint and tsc runs (RRDPLAT-143).
- Spot runners are now 2 vCPU / 8 GB general-purpose types (`m6a.large`, `m7a.large`, `m5a.large`, `m5.large`) with a
  US$0.05 an hour cap; the 4 GB `c`-family types ran out of memory (RRDPLAT-143). The owner chose to bring the checks
  under 8 GB in the repos (RRDPLAT-144 to 148) instead of paying for 16 GB. Needs a `terraform apply` only to drop the
  old types.
- New reusable workflow `route-runner.yml`: the same runner routing for any workflow job outside the shared CI, so no
  repo has to pin `rr-local` (RRDPLAT-114). A test keeps its `route` job identical to the one in `reusable-ci.yml`.
- Runner routing skips a Mac that carries the label `rr-local-paused`, so a machine with a bad network is taken out of
  rotation in the org's runner settings with no change to any repo (RRDPLAT-114).

## 8.0.0 (2026-11-29)

Breaking: every consumer syncs the new `buildproveship-rules` skill and adds its AGENTS.md and CLAUDE.md block (RRDPLAT-141).

Shared design and product rules for every agent (owner request, 29 Nov 2026).

- New skill `buildproveship-rules`: the owner's rules for all work, the design rules and one file per product (Design
  Studio, Test Management, Test Data Management, Visual Testing, onboarding and the rest), each rule dated. `sync`
  writes it next to `buildproveship-code-quality` with its own `.claude/skills` stub.
- `skill-drift` also fails when the rules skill copy differs, or when AGENTS.md or CLAUDE.md does not point to
  `skills/buildproveship-rules/SKILL.md`. The AGENTS.md, CLAUDE.md and Copilot templates carry the new block.
- `commit-msg` fails a commit that changes a decision record (`approvals.md`, `approvals.json`, `decisions.md`,
  `decisions.json`, `design-standard.md`, `docs/decisions/`) without a `Rules: updated <ref>` or
  `Rules: no change (<reason>)` line, so the rules stay current with every owner decision.

Fewer false positives in the 7.0.0 guardrails (RRDSCRUM-437).

- `hand-written-xml-parser` skips regexes over HTML element names (`<script>`, `<style>`, `<table>`, `<button>` and so on) and the `<think>` tag: those scan HTML or model text, not XML. Measured on `origin/main` of 11 repos: 0 hits after this change (16 before, all HTML scanners).
- `legacy-path-name` no longer matches an upstream version number such as `osv-schema-v1.9.2.json`. The remaining hits are versioned contract files (list their folders in `contractPaths`) and one brand-asset folder.

## 7.0.0 (2026-11-28)

Breaking: the shared tools drop the ReleaseReady name. No aliases are kept; every consumer updates in the same rollout.

- Commands: `releaseready-guardrails` is now `buildproveship-guardrails`, `releaseready-hooks` is now `buildproveship-hooks`.
- Config file: `releaseready-guardrails.json` is now `buildproveship-guardrails.json`.
- ESLint: the `releaseready()` helper is now `buildproveship()` and its config names use the `buildproveship/` prefix.
- The duplicate full `releaseready-code-quality` skill copy under `skills/` is removed; `buildproveship-code-quality` is the only full copy. The `.claude/skills/releaseready-code-quality/SKILL.md` alias stub stays, and `skill-drift` still requires it until the alias is retired.
- Includes the two guardrails below (RRDSCRUM-437).

Two guardrails for the Nov 2026 defect classes (RRDSCRUM-437).

- `hand-written-xml-parser`: a regex over tag text (`<tag[^>]*>(.*?)</tag>`, in a literal or a `RegExp` string) in source. Use a maintained XML parser. Allowlistable with a reason.
- `legacy-path-name`: a tracked file or folder named `v1`, `legacy` or `compat` (whole word). Generated sources and the new `contractPaths` setting (published contract folders such as `schema/v1`, each with a reason) are exempt.
- Both are error-level rules; the release that ships them is a minor or major per the release policy. No existing rule changes.

## 6.7.0 (2026-11-28)

Cheapest-runner routing for the shared CI (RRDPLAT-114).

- `reusable-ci.yml` gains a short `route` job. With the new default `runner: auto` it sends `ci` to GitHub-hosted `ubuntu-24.04` for public repos and fork PRs, otherwise to the self-hosted `rr-local` runner when it is online and idle, otherwise to the new `spot-runner` label if the caller sets one, otherwise to `ubuntu-24.04`. GitHub does not fall back between labels, so the job asks the API first. Any other `runner` value is used as given. `ci / ci` keeps its name; drafts still skip it.
- Runner status is read with a short-lived token from a read-only GitHub App (new optional secrets `runner-router-client-id` and `runner-router-private-key`, passed by the caller template). Without them the Mac is skipped, never guessed. No repo or organisation name is written in the workflow.
- Behaviour change for consumers: the default is no longer a fixed `rr-local`; a consumer that passed `runner:` explicitly is unchanged. The spot runner itself (AWS) is set up separately and only used when `spot-runner` is set.
- `infra/ci-runners/` holds the Terraform config for the spot runner (github-aws-runners module, pinned): at most 2 instances, spot only, ephemeral, no NAT gateway. Not applied by CI; the account owner applies it. A budget action (`budget.tf`) is the hard ceiling: US$20 a month, then new launches are denied, and an EventBridge schedule lifts the block at 00:05 UTC on the 1st of each month.
- The scale-up Lambda reserves no concurrency (`scale_up_reserved_concurrent_executions = -1`): a new AWS account allows 10 concurrent executions and requires 5 unreserved, so reserving 1 failed the first apply. The 2-instance cap stays in `runners_maximum_count`.
- The spot runner image gets `gh` and `jq` at boot (`userdata_post_install`): the first spot run failed with exit 127 because Amazon Linux does not ship `gh`, which the changed-files classifier uses. `gh` comes from GitHub's signed dnf repository.
- The spot runners boot a prebaked Ubuntu 24.04 image instead of installing tools at boot on Amazon Linux (`infra/ci-runners/image/`, built with Packer from the module's own template at the pinned release): the first two spot runs failed on a missing `gh`, then on Chromium's libraries. The image has the runner, gh, jq, Node 24 in the tool cache and Chromium's libraries; it costs roughly US$0.50-1 a month to keep and is rebuilt monthly.
- No ESLint or guardrails rule changes.

## 6.6.0 (2026-11-27)

Merge-queue ready CI (RRDPLAT-114).

- The caller template `templates/workflows/pr.yml` also triggers on `merge_group` (`checks_requested`), so the required `ci` check reports on a merge queue's temporary branch. Before, a queue would wait forever for `ci`. A consumer adds the same three lines to its own `pr.yml` when it turns the queue on.
- `reusable-ci.yml` still cancels a superseded run on a new push, but only for `pull_request` events; a `merge_group` run is never cancelled, because that ejects the PR from the queue. Config's own `pr.yml` gets the same trigger and rule. No rule changes for consumers.

## 6.5.0 (2026-11-27)

Pre-commit no longer fails on ignored generated files (RRDTM-141).

- The shared lint-staged command runs `eslint --max-warnings 0 --no-warn-ignored --fix`. Before, staging a file the repo's ESLint config ignores (for example generated OpenAPI types) made ESLint report "File ignored because of a matching ignore pattern" as a warning, and `--max-warnings 0` failed the commit, so such files could not be committed without bypassing the hook. Ignored files are still formatted by Prettier; files ESLint checks are linted as before. Consumers with their own root `lint-staged.config.mjs` that forwards `@buildproveship/config/lint-staged` get it on upgrade; a consumer-owned command needs the flag added by hand. No rule changes.

## 6.4.0 (2026-11-27)

Keep apps on the design system (RRDSCRUM-682).

- Renovate preset: `@buildproveship/ui-web` and `@buildproveship/tokens` updates open at any time (not Monday), skip the 3-day release age, group as "design system", and automerge when `ci` is green. Before, the weekly group never automerged, so apps sat on an old palette. Consumers pick it up with no change (they extend `github>buildproveship/config`).
- The skill's smell table, the AGENTS.md and CLAUDE.md templates and this repo's own copies say it: no literal colour, no re-declared palette variable and no local copy of a ui-web component; list the app's source globs in `designSystem.paths` (the `literal-colour` and `local-ui-component` guardrails from 6.3.0). Consumers get the text with `npx releaseready-guardrails sync`.

## 6.3.1 (2026-11-26)

- The skill's design row now says to start from Design Studio, not the retired Design Library hub (owner ruling, 26 Nov 2026). No rule or guard changes. A consumer's `skill-drift` check fails until it upgrades and runs `npx releaseready-guardrails sync`.

## 6.3.0 (2026-11-26)

- New opt-in guardrails `local-ui-component` and `literal-colour` (design-lint rule 10, owner decision 26 Nov 2026). A repo lists `designSystem.paths` in `releaseready-guardrails.json`; matching `.ts`, `.tsx` and `.css` files (not tests) fail when they declare a component with a `@buildproveship/ui-web` name (`Button`, `Notice`, `StateMessage` and the rest of the v8 set) or type a literal colour (`#hex`, `rgb()`, `hsl()`, `oklch()`) instead of a `@buildproveship/tokens` variable. Repos that do not opt in see no change, so this is a minor release. Measured on buildproveship `apps/web/src` on 26 Nov 2026: 132 findings (65 in the local copy `ui/`, 32 in `style.css`), which that repo allow-lists with a `max` and a removal reason until the local copy is deleted.
- The caller template no longer triggers on `push` to `main`. `main` requires an up-to-date branch and the `ci` check, so the PR run already checked the tree that merges; the second run after every merge only burned minutes (RRDPLAT-114). `npm run check:workflow-cost` now fails a workflow that has both `pull_request` and `push`. Consumers drop the two `push:` lines from `pr.yml` (the rollout does it on its next run).

## 6.2.0 (2026-11-25)

All repos run on the self-hosted Mac runner (owner decision, "All savings, CI on your Mac", 25 Nov 2026, RRDPLAT-114).

- `reusable-ci.yml` and `reusable-nightly.yml`: the `runner` input now defaults to `rr-local` (was `ubuntu-24.04`), so no repo needs a runner rule of its own. Fork PRs still always run on `ubuntu-24.04`. A consumer that pins 6.2.0 needs the `rr-local` runner registered for its repo or org; one that must stay hosted passes `runner: ubuntu-24.04`.
- The rollout no longer has a per-repo `selfHosted` field and renders no `runner:` input; every repo is on `rr-local`, so a GitHub-hosted job in any repo is flagged as a runner migration.
- Push-once rule (RRDPLAT-114): the delivery rules in `AGENTS.md` and `templates/AGENTS.md` tell agents to keep a pull request a draft until the full local check passes, then push and mark it ready in the same turn. `npm run check:workflow-cost` also fails a hosted job on `pull_request` that does not skip drafts.

## 6.1.0 (2026-11-25)

Actions budget guardrails (RRDPLAT-114). The org's US$10/month Actions budget was spent on 25 Nov 2026.

- `reusable-ci.yml` runs as one job, `ci`, instead of three (classify, checks, report). Every hosted job bills at least one minute, so each run bills about two fewer minutes. The required check is still `ci / ci`; a docs-only PR still reports success and logs that checks were not run. The classifier script is identical to `classify-changes.yml` (a test fails if they differ); that workflow stays for non-Node consumers. Callers must grant `pull-requests: read`, as before.
- New `npm run check:workflow-cost` (`scripts/check-workflow-cost.js`, part of `npm run check`): fails on hosted macOS, Windows or larger runners, jobs without `timeout-minutes`, `push` triggers without a branch or tag filter, and schedules that run more than weekly. Consumers can run it against their own `.github/workflows`.
- The nightly caller template runs weekly instead of daily. Consumers that copied it keep their own cron; run `check:workflow-cost` to find daily hosted schedules.
- `docs/ci-budget-bypass.md`: the temporary `ci / ci` bypass runbook (local checks plus PR evidence) and how to switch it off at the billing reset.

## 6.0.0 (2026-11-25)

Breaking: code duplication is capped at 1% in every repo (owner decision, 25 Nov 2026, RRDSCRUM-662).

- jscpd fails above 1% when a repo sets no threshold (was 3%). `jscpd.threshold` may only be lowered: the schema rejects any value above 1, so the old "higher threshold with a reason" escape is gone, and so are `jscpd.reason` and `jscpd.ignore`.
- jscpd skips the same generated sources as the line limit: the built-in `generated/`, `generated.*`, `*.generated.*`, `*.gen.*` and `*.min.js` globs, plus each repo's `fileLength.generated` entries (every one with a reason). Hand-written code always counts.
- Measured on main on 25 Nov 2026 with these settings: buildproveship 3.84%, test-management 3.89%, test-data-management 1.33% (generated OpenAPI client not counted), universal-playwright-framework 1.78%, buildproveship-product-tests 1.22%, frontend-ui 1.09%; universal-api-framework 0.75%, config 0.46%, observability and universal-appium-framework 0%. A repo moves to `^6.0.0` once its main is at or under 1%: delete `jscpd.threshold`, `jscpd.reason` and `jscpd.ignore` from `releaseready-guardrails.json` and run `npx releaseready-guardrails sync`.

## 5.2.0 (2026-11-25)

GitHub Team follow-up (BPS-105). This release also ships the RRDPLAT-111 fixes merged since 5.1.0 (#43 to #57), including the fail-closed docs-only classifier that `reusable-ci.yml` calls with the `$/` self-repository reference.

- `reusable-ci.yml` and `reusable-nightly.yml`: the `runner` input defaults to GitHub-hosted `ubuntu-24.04` instead of the self-hosted `rr-local` (owner decision, 25 Nov 2026, BPS-105). frontend-ui stays on `rr-local` (`selfHosted: true` in `rollout-repos.json`, so the rollout renders `runner: rr-local` for it). Consumers that relied on the old default move to hosted runners when they bump their pin.
- The rollout's AGENTS.md note and PR body name the runner each repo uses. The runner-migration review now flags a hosted job only in a self-hosted repo.
- Skill rule 7, the checks reference and the rollout's AGENTS.md note: agents may merge their own PR once `ci` is green (owner decision, 25 Nov 2026).
- `buildproveship-code-quality` skill (rule 7 and the checks reference): the buildproveship org is on GitHub Team, so org rulesets now require `ci` on an up-to-date branch in buildproveship, frontend-ui, test-management and test-data-management, with auto-merge on. Removed the text saying those repos are on the free plan and that a local Claude Code hook blocks `gh pr merge`. Consumers pick it up with `npx releaseready-guardrails sync` after the next release.

## 5.1.0 (2026-11-23)

BuildProveShip rebrand of docs, metadata and the shared skill (BPS-92).

- The skill is now `buildproveship-code-quality` (source `skill/buildproveship-code-quality/`, repo copy `skills/buildproveship-code-quality/`). The old name `releaseready-code-quality` keeps loading: `releaseready-guardrails sync` writes an alias stub at `.claude/skills/releaseready-code-quality/SKILL.md`, deletes the old `skills/releaseready-code-quality/` copy, and `skill-drift` reports an old copy left behind. Consumers: bump to `^5.1.0`, run `npx releaseready-guardrails sync`, and point AGENTS.md and CLAUDE.md at `skills/buildproveship-code-quality/SKILL.md`.
- New rule `old-brand`: new "ReleaseReady" in Markdown outside history fails. History paths (`CHANGELOG.md`, `LICENSE*`, `docs/history/`, `docs/decisions/`, `docs/findings/`, `docs/design/approvals.*`, `docs/design/*-record.md`, `_review/`) and lines saying "formerly", "renamed", "rebrand", "(history)" or "previously" are exempt. Inline code, fenced code blocks and URLs are not scanned (they quote identifiers, paths and links that code changes and org-reference PRs rename). Lowercase tool names (`releaseready-guardrails`, `releaseready-hooks`, the `releaseready()` ESLint helper) are kept and are not the brand. Allowlist with a reason like any other rule.
- Docs, templates, workflow comments and package description name BuildProveShip. The `releaseready-guardrails` and `releaseready-hooks` bins and `releaseready-guardrails.json` keep their names (renaming them breaks every consumer's scripts and allowlist).

## 5.0.1 (2026-11-23)

- `reusable-ci.yml` checks out with `fetch-depth: 0`, so `origin/main` exists in the job. Before, a check-command that compared against the merge target (test-data-management's `openapi:check`, `git ls-tree origin/main`) failed with exit 128 on every non-docs PR. Callers pick this up by pinning the new commit.

## 5.0.0 (2026-11-23)

Breaking: the package is now `@buildproveship/config` (BPS npm scope migration). The GitHub org was renamed to `buildproveship` and GitHub Packages scopes must match the org.

- Consumers change every `@releaseready/config` import, `package.json` dependency and `.npmrc` line to `@buildproveship/...` (`@buildproveship:registry=https://npm.pkg.github.com`), and install `^5.0.0`.
- Renovate preset, rollout script, templates, workflows' `scope:` and the guardrails' internal-package check use the new scope. The `releaseready-guardrails` bin and `releaseready-code-quality` skill names are unchanged.
- New test `test/scope.test.js` fails on any tracked `@releaseready` reference outside `CHANGELOG.md` and `docs/history/`.
- `@releaseready/config` stays on the registry for history; it is deprecated once all consumers have moved.

## 4.2.1 (2026-11-23)

Skill text only, no change to exports (RRDSCRUM-484):

- `releaseready-code-quality` smell → fix table: new row for linking or building from a design copy, an old Library or memory. The Design Library hub is the design source of truth, and the hub wins over code, repo records and Confluence (owner ruling, 23 Nov 2026).

## 4.2.0 (2026-11-22)

New, no change to existing exports (RRDPLAT-104):

- `releaseready-hooks` bin and `hooks/` (RRDPLAT-104): `install` (Husky), `pre-commit` (lint-staged and `gitleaks git --staged`), `commit-msg` (Jira key), `pre-push` (blocks `main`, requires a branch rebased on a freshly fetched `origin/main`, type-check, affected tests), `verify`. Adds `husky` and `lint-staged` as dependencies and raises `engines.node` to `^22.22.1 || >=24.0.0` (lint-staged's minimum). New action `.github/actions/install-gitleaks`.
- Reusable workflows `reusable-ci.yml` and `reusable-nightly.yml`, caller templates under `templates/workflows/`, and `templates/copilot-setup-steps.yml`. The runner is an input defaulting to `rr-local`; fork PRs always run hosted. The Copilot rules template says agents never use `--no-verify`.

## 4.1.0 (2026-11-22)

New, no change to existing exports:

- `releaseready-guardrails`: `runtime-assert` is now in the config schema's `allow[].rule` list, so a reviewed `assert` can be allowlisted with a reason like every other rule. Before, such an entry failed config validation, so a repo could neither fix nor allow a `runtime-assert` finding in a frozen snapshot. A test now fails when a rule the scanners emit is missing from that list.

- `@releaseready/config/dotenv` (`loadEnv`), `@releaseready/config/allure` (`allureReporter`) and `@releaseready/config/templates/*` (AGENTS.md, CLAUDE.md, copilot-instructions.md). Adds `dotenv` as a dependency (RRDSCRUM-420).
- `security-scan`: new step fails when tracked TypeScript uses `satisfies` as an identifier. Semgrep 1.186.0 still skips such lines (PartialParsing) without failing `--error`. Consumers can delete their own copy of this check (RRDSCRUM-395).

## 4.0.0 (2026-11-22)

New error-level rules, major release: a repo moving from 3.x can fail `releaseready-guardrails` until it fixes or allowlists the new findings. Measured with `--static` on `origin/main` of every consumer repo on 21 Nov 2026, after each repo's own allowlist:

- `suppression-without-reason`: 0 everywhere (the ESLint comments plugin already enforces it for `eslint-disable`; this also covers `@ts-ignore` / `@ts-expect-error`).
- `argv-index`: ReleaseReady 42, frontend-ui 13, universal-api-framework 5, releaseready-product-tests 4, test-data-management 3, test-management 3, universal-playwright-framework 3, universal-appium2-framework 1, the rest 0.

- `releaseready-guardrails` (RRDSCRUM-436): new rule `suppression-without-reason` fails on `eslint-disable*`, `@ts-ignore` or `@ts-expect-error` with no reason (`-- reason` for ESLint, text after the TS directive, or an explaining comment on the line above). New rule `argv-index` fails on `process.argv[<n>]`; use `node:util` `parseArgs`. Both can be allowlisted with a reason.

## 3.0.0 (2026-11-21)

Major release: it adds error-level rules, so a repo moving from 2.x can fail `releaseready-guardrails` until it fixes or allowlists the new findings. Measured with `--static` on `origin/main` of every consumer repo on 21 Nov 2026, after each repo's own allowlist:

- `oversized-source-file`: ReleaseReady 27, ai-orchestrator 18, test-management 4, universal-playwright-framework 3, frontend-ui 2, code-quality 1, universal-api-framework 1, the rest 0.
- `hand-written-archive-parser`: code-quality 3, ReleaseReady 1 (`apps/portal-tests/code-quality-fixture.ts`), ai-orchestrator 1, the rest 0.
- `hardcoded-tmp`: ReleaseReady 2 (container tmpfs paths, now allowlistable), the rest 0.
- `unpublished-internal-dependency`, `tracked-build-output`: 0 everywhere.

- `releaseready-guardrails` (RRDSCRUM-390): `hardcoded-tmp` can now be allowlisted with a reason like every other rule (for example a `/tmp` path inside a container). The rule is unchanged: still on by default, still an error, same matching; only recording a reviewed exception is new.
- `releaseready-guardrails` (RRDSCRUM-435): new rule `oversized-source-file` fails on a non-generated JS/TS/Python source file over 1,000 lines. The limit is `fileLength.maxLines` (a higher limit needs a `reason`). Generated files are excluded by default globs plus `fileLength.generated` entries, each with a reason. Rules now receive the repo's config (`findAll(root, config?)`). This is a new error-level rule, so a major release. Counts on `origin/main` are at the top of this release.
- `releaseready-guardrails` (RRDSCRUM-434): new rules `unpublished-internal-dependency` (`@releaseready/*` from git, a tarball, or a local or `dist/` folder where `dependency-source` does not look: `npm:` aliases, `overrides`, lockfile links outside the repo and release-tarball `resolved` URLs) and `tracked-build-output` (a tracked `dist/` or `build/` folder). `tracked-ds-store` can now be allowlisted with a reason like every other rule. New error-level rules, so a major release.
- `releaseready-guardrails`: new rule `hand-written-archive-parser` (raw inflate from `node:zlib` or a ZIP local-file-header signature in source), the permanent guard for RR-08. A new error-level rule, so a major release. The RR-08 reader was removed by ReleaseReady PR 369; counts on `origin/main` are at the top of this release.
- Licensed under Apache-2.0 (`LICENSE`, `package.json`); previously `UNLICENSED`. Owner decision, 20 Nov 2026.

## 2.3.0 (2026-11-20)

- `releaseready-guardrails`: new rules `runtime-assert` (a Python `assert` outside tests) and `hardcoded-tmp` (a literal `"/tmp"` in non-test source), from the SonarCloud findings on ai-orchestrator. Measured against `origin/main` of every consumer repo: 0 findings.
- `releaseready-code-quality` skill: new rule 9, "every finding gets a permanent guard" (a lint or guardrail rule, then a test, then a skill row, in the same PR as the fix), with the known scanner patterns and four new smell rows. SonarCloud stays on its Free plan for the repos it already covers (main branch only, scope reduced under 50k private lines); semgrep in `security-scan` is the shared scanner for every repo.

## 2.2.4 (2026-11-20)

- Renovate preset, to keep CI minutes low (owner: "keep the cost to minimum"): every non-major update, of any dependency type, now goes into one weekly PR per repo; major updates wait on the Dependency Dashboard for the owner's approval; at most 2 Renovate PRs are open at once. Security alerts still open immediately.

## 2.2.3 (2026-11-20)

- `releaseready-guardrails`: new rule `tracked-ds-store` fails when any `.DS_Store` is in the git index (`git ls-files`, any depth); untracked or ignored ones pass. macOS rewrites a tracked `.DS_Store` and dirties every checkout. Released as a patch on the owner's instruction. Measured against `origin/main` of every consumer repo: 0 findings except ReleaseReady and observability (1 each, being removed in their own PRs) and this repo (1, removed in its own PR).

## 2.2.2 (2026-11-19)

- Renovate preset: Mend-hosted Renovate can read the private `@releaseready/*` packages (`npmrc` scope registry plus an `npm.pkg.github.com` host rule using the `GH_PACKAGES_TOKEN` Mend org secret). `@releaseready/*` updates are grouped and never automerged.

## 2.2.1 (2026-11-19)

- `security-scan`: scanner downloads retry (curl `--retry 5 --retry-all-errors`); a flaky `curl: (18) partial file` failed PR checks on the self-hosted runner.

## 2.2.0 (2026-11-19)

- `security-scan` action also runs on macOS arm64 (self-hosted runner): darwin-arm64 gitleaks, trivy and zizmor with their own pinned SHA-256s,
  chosen by `runner.os` and `runner.arch`; any other platform fails clearly. Linux x64 behaviour is unchanged. The runner needs python3 (semgrep venv).

- Skill: the repo `universal-appium2-framework` is now `universal-appium-framework` (UA2-22). Consumers get the new text on the next release and `releaseready-guardrails sync`.

## 2.1.0 (2026-11-19)

- New composite action `.github/actions/security-scan`: gitleaks, trivy fs, semgrep and zizmor, each version pinned
  (binaries are checksum-verified; the org allows only GitHub-owned actions). `pr.yml` runs it in every repo.
  Baselines live in the consumer repo (see README "Security scanners").

## 2.0.1 (2026-11-19)

- Skill: merge only when `pr.yml` is green; says where GitHub branch protection enforces it and where the local
  merge hook does (free-plan private repos).

## 2.0.0 (2026-11-19)

Breaking: new error-level rules, so consumers fix or explicitly allow each finding when they upgrade.

- ESLint: every `eslint-disable*` comment needs `-- reason` and names its rules
  (`@eslint-community/eslint-comments`); `@ts-ignore` and `@ts-nocheck` are banned and `@ts-expect-error` needs a
  description (`@typescript-eslint/ban-ts-comment`, on JS files too); focused `.only` tests fail (`no-only-tests`).
- New `releaseready-guardrails` bin: dependency sources, tsconfig private paths and strictness, builds inside
  `node_modules`, copied shared code, legacy markers, skipped tests, unexplained rule overrides, README history, skill
  drift, knip and jscpd. Allowlist with reasons and ratchet counts in `releaseready-guardrails.json`.
- Ships the `releaseready-code-quality` skill; `releaseready-guardrails sync` installs it in a repo.
- Removed the default export of `@releaseready/config/eslint`; import `{ releaseready }` (every consumer already does).

## 1.0.0 (2026-11-18)

First release: ESLint flat config (typescript-eslint strict-type-checked and stylistic-type-checked; React presets
@eslint-react, react-hooks and jsx-a11y-x), Prettier config, strict tsconfig base and Renovate preset.
