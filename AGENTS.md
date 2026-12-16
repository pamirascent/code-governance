# AGENTS.md — @pamirascent/code-governance

This repo is the one source of the shared ESLint, Prettier, tsconfig and Renovate settings, the
`buildproveship-guardrails` checker and the `buildproveship-code-quality` skill. Every BuildProveShip repo consumes it.

## Design and product rules (all agents)

Load `skills/buildproveship-rules/SKILL.md` at the start of any design, product or feature work: its owner rules always,
its design rules for any screen or copy, and the file for the product you work on. When the owner decides something,
update that file in pamirascent/code-governance in the same piece of work as the Jira comment. This applies to every agent: Claude, Codex and ChatGPT,
Copilot, local models and the product's Bedrock agents.

## Code quality (all changes)

Follow the five guiding principles at the top of the `buildproveship-code-quality` skill (one source of truth, maximum reuse, official guidance first, no anti-patterns, rename as you go).
Follow `skills/buildproveship-code-quality/SKILL.md` before writing code and before saying a change is done: no legacy
or compatibility code without a named consumer; search npm, the SDK, the framework or the CLI before writing a
helper; import shared code from `@buildproveship/test-management`, TDM `dev-fixtures`, `@pamirascent/code-governance`,
`@buildproveship/ui-web` or `@buildproveship/tokens`, never copy it; depend on published `^` versions only; never weaken
a lint rule, test or guard to go green, and give every disable comment a reason; READMEs describe today's code.
An app takes its colours and components only from `@buildproveship/tokens` and `@buildproveship/ui-web`: no literal colour, no re-declared palette variable and no local copy of a ui-web component. List the app's source globs in `designSystem.paths` in `buildproveship-guardrails.json` and `check:guardrails` fails on any of them. Renovate groups ui-web and tokens in a dedicated PR.
The check command is `pnpm run check`; it runs `pnpm run check:guardrails` in Cloud CI.

## Working here

- Git hooks (`.husky/`, from `hooks/`) run on every commit and push. Never use `--no-verify`, never edit a hook to get past it, never push to `main`.
- The canonical skill library lives in `skills/`. Edit it there and keep `skills/` as the single source of truth (no
  duplicate `.claude/skills/` copies); consumers get updates with `pnpm exec buildproveship-guardrails sync`
  (add `--pack <core|design|lessons|agents|all>` or `--skills <csv>` for opt-in packs) after upgrading.
- A new error-level rule (ESLint or guardrails) is a major release; a fix or a narrower rule is a minor or patch.
  Measure a new rule against every consumer repo before releasing it, and list the counts in the PR.
- Release: bump `version` and add a `CHANGELOG.md` entry in the PR; merging it tags `vX.Y.Z` and publishes (`release.yml`, RRDPLAT-40). Nobody pushes a release tag by hand.

## Delivery rules

- Rules for people and agents: [How we work](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/27328513) and [Reuse first](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/27230233).
- Read only the ticket's **Agent brief** first ([template](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/26411190): Goal, Files, Done when, Blocked by/Reuses, Model); history and background are in the comments.
- Before you create a ticket, a branch or a helper, search Jira and the Reuse first list, then extend or link what exists.
- Fetch and rebase on `origin/main` before every push, open draft pull requests, and run the checks locally.
- Push cleanly (thin `pre-commit` < 3 s everywhere; `pre-push` < 2 s on verified `hosted-merge-gate` repos, or lock-free local `check` on non-hosted repos), and let Cloud CI (`ci / ci`) run full test suites before merging with `buildproveship-hooks merge-proof`. Run `pnpm run check:workflow-cost` on `.github/workflows` before adding or changing a workflow.

## Git hooks are the gate (all agents)

- Thin local hooks + Cloud CI single source of truth (`RRDPLAT-533`): `pre-commit` runs cached Prettier on staged files + `gitleaks git --staged` (< 3 s), `commit-msg` checks the Jira key (< 50 ms), and `pre-push` blocks direct pushes to `main` and protects immutable release tags (< 2 s on verified `hosted-merge-gate` repos; non-hosted consumers without a required Cloud CI check continue running lock-free local `check` on clean `HEAD` branch pushes until Cloud PR CI + branch protection are enabled, with no `~/.cache/bps-check.lock`).
- Trunk-based development (RRDPLAT-190): `main` is the only long-lived branch. One short-lived branch per Jira ticket (`feature/<KEY>-<n>-<name>`, `bugfix/`, `hotfix/`) merges into `main`; unfinished work hides behind a feature flag. Never create `dev`, `uat`, `prod`, `develop`, `staging` or `release/*` branches. Releases are tags on `main` (`vX.Y.Z` or `<package>@X.Y.Z`) that never move; environments deploy a tag.
- Never bypass a hook: no `--no-verify`, no `git commit -n`, no `HUSKY=0`, no `core.hooksPath` override. Claude Code refuses these commands through `.claude/settings.json`; every other agent (Codex, Copilot, local models) follows the same rule. If a hook fails, fix the cause; if the hook itself looks wrong, stop and say so.
- Merge your own PR only after Cloud CI (`ci / ci`) + `buildproveship-hooks merge-proof` pass and the recursive GitHub Copilot PR review loop is clean (0 findings, 0 unresolved threads). Hold it with the `do-not-merge` label until then. A history-preserving move uses a merge commit (`needs-merge-commit`).
- Agents push and merge their own work (RRDPLAT-191, owner, 5 Dec 2026): push your own short-lived branch and merge your own PR with `gh pr merge` once the rule above holds; do not hand the push or merge to Rahul. Never merge with `--admin`, never force-push or push to `main`, never commit a secret, and never run `terraform apply` or `terraform destroy`. The one-tap human gate stays only for Prod deploys and Terraform applies, and an agent never approves either: no GitHub environment review, no `approve` comment on a Terraform approval issue, no Prod `workflow_dispatch`. Run `pnpm install --frozen-lockfile --ignore-scripts` (optionally adding `--store-dir "$PNPM_STORE_DIR"` when using a shared cache) and `pnpm run prepare` in a fresh clone or worktree before committing (`.npmrc` sets `ignore-scripts=true`, never use `shamefully-hoist`). On Rahul's Mac the Claude Code auto-mode rules live in `~/.claude/settings.json` (`autoMode`), which only Rahul edits.
- Renovate opens monthly updates and weekly security fixes. Only allowlisted repositories with required green Linux CI automerge eligible non-major and security PRs. Other majors and all code-governance repository PRs require manual merge.

## Working without Claude (all agents)

Nothing here needs Claude. How any agent picks up work, runs `pnpm run check`, merges its own PR with
`gh pr merge --squash --match-head-commit`, checks the Dev keeper and asks Rahul for approvals is in
[docs/working-without-claude.md](docs/working-without-claude.md) (RRDPLAT-504).

## Architecture ratchet (RRDPLAT-565 / RRDPLAT-566)

- Work in a temporary checkout with `WORK=$(mktemp -d)` and `trap 'rm -rf "$WORK"' EXIT`. Use portable paths. Resolve `@pamirascent:registry=https://registry.npmjs.org` anonymously.
- Use typed configuration, the approved data layer, native fetch and generated TypeScript clients, the Google Gen AI Interactions API and structured logging. Use shared ESLint with Biome or Oxlint for fast feedback, and Ruff, Mypy and Vulture for Python.
- Avoid raw SQL and SQLite drivers, Axios, Hey API, Java OpenAPI Generator, raw Gemini REST or classic generation, urllib.request, platform locks, ThreadingHTTPServer, scattered environment reads and production console calls. Keep generated inventory and copied hook code out of Git.
- Preserve these eight custom domains.

  1. Design Studio generation, lint and export
  2. Release readiness evidence and authority
  3. Test management provenance and case identity
  4. Test data leases, JWE and digests
  5. Runner login approval and evidence ownership
  6. Tokens and UI grammar
  7. Orchestrator data gates, routing and quotas
  8. Governance rule semantics

- Run `bps-arch-guard --staged` before commit, then `bps-arch-guard --base origin/main` for the full comparison. Production files have a 500-line ceiling. Existing debt may only shrink per file and rule. Review reductions from `bps-arch-guard --baseline`. Never raise a ceiling.
- Verify findings against the current revision. Link duplicates and test false positives as valid cases. Cover each confirmed cause and a variant with failing fixtures plus a passing control. Prefer a shared rule, a focused contract test or a safer default. Reserve checklists for judgment calls.
- Require green Linux CI and recursive GitHub Copilot review. Fix valid findings with tests, reply with the commit SHA, resolve threads and re-request review until the current head has zero new findings and zero unresolved threads. Never bypass hooks or merge protections.

## Test-first delivery

Agree on Given, When and Then with the requester before implementing behavior, including client work.
Start each feature scenario and corresponding acceptance test title with the same unique ID such as `[PAY-1]`.
Commit the failing test first, run it, and record `Red run: <full test commit SHA> <failing command>` on its own PR line.
Implement the smallest passing change, refactor, rerun and record the green result.
Every logic change needs tests. Prefer E2E through the real user or service path. Explain any lower-level choice.
Begin each test with the following four lines, choosing one classification (unit, component, contract, integration or e2e)
and evidence type (synthetic or real). Only the owner may approve tests.

```js
// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Reject a missing scenario ID before dispatch.
```
