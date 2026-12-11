# Agent instructions

Read [.github/copilot-instructions.md](.github/copilot-instructions.md) before working in this repository. It holds the shared rules, including tests and classification.

## Design and product rules (all agents)

Load `skills/buildproveship-rules/SKILL.md` at the start of any design, product or feature work: its owner rules always,
its design rules for any screen or copy, and the file for the product you work on. When the owner decides something,
update that file in pamirascent/code-governance in the same piece of work as the Jira comment, and put a `Rules:` line
in the commit (the shared `commit-msg` hook checks it). This applies to every agent: Claude, Codex and ChatGPT,
Copilot, local models and the product's Bedrock agents.

## Code quality (all changes)

Follow the five guiding principles at the top of the `buildproveship-code-quality` skill (one source of truth, maximum reuse, official guidance first, no anti-patterns, rename as you go).
Follow `skills/buildproveship-code-quality/SKILL.md` before writing code and before saying a change is done: no legacy
or compatibility code without a named consumer; search npm, the SDK, the framework or the CLI before writing a
helper; import shared code from `@buildproveship/test-management`, TDM `dev-fixtures`, `@pamirascent/code-governance`,
`@buildproveship/ui-web` or `@buildproveship/tokens`, never copy it; depend on published `^` versions only; never weaken
a lint rule, test or guard to go green, and give every disable comment a reason; READMEs describe today's code.
An app takes its colours and components only from `@buildproveship/tokens` and `@buildproveship/ui-web`: no literal colour, no re-declared palette variable and no local copy of a ui-web component. List the app's source globs in `designSystem.paths` in `buildproveship-guardrails.json` and `check:guardrails` fails on any of them. Renovate opens ui-web and tokens updates at once and never automerges them: check each PR out on the Mac, run `pnpm run check`, then merge, so keep up with them.
The check command is `<command>`; it runs `pnpm run check:guardrails`, which the pre-push check enforces.

## Git hooks are the gate (all agents)

- On `hosted-merge-gate` repos, `pre-push` runs the fast Tier 1 `check:push` gate and green Cloud CI (`ci / ci`) on the PR head SHA is the authoritative merge proof (`buildproveship-hooks merge-proof`, without requiring `~/.cache/bps-prepush-passed`). On repos without hosted PR CI, `pre-push` runs `pnpm run check` locally as the gate (`pre-commit` always runs lint-staged and gitleaks).
- Trunk-based development (RRDPLAT-190): `main` is the only long-lived branch. One short-lived branch per Jira ticket (`feature/<KEY>-<n>-<name>`, `bugfix/`, `hotfix/`) merges into `main` within days; unfinished work hides behind a feature flag. Never create `dev`, `uat`, `prod`, `develop`, `staging` or `release/*` branches. Releases are tags on `main` (`vX.Y.Z` or `<package>@X.Y.Z`) that never move; environments deploy a tag. Pre-push enforces all of this.
- Never bypass a hook: no `--no-verify`, no `git commit -n`, no `HUSKY=0`, no `core.hooksPath` override. Claude Code refuses these commands through `.claude/settings.json`; every other agent (Codex, Copilot, local models) follows the same rule. If a hook fails, fix the cause; if the hook itself looks wrong, stop and say so.
- Merge your own PR only after `buildproveship-hooks merge-proof` passes on the branch head you are merging (green `ci / ci` on `hosted-merge-gate` repos, or local pre-push `pnpm run check` elsewhere). Hold it with the `do-not-merge` label until then. A history-preserving move uses a merge commit (`needs-merge-commit`).
- Agents push and merge their own work (RRDPLAT-191, owner, 5 Dec 2026): push your own short-lived branch and merge your own PR with `gh pr merge` once the rule above holds; do not hand the push or merge to Rahul. Never merge with `--admin`, never force-push or push to `main`, never commit a secret, and never run `terraform apply` or `terraform destroy`. The one-tap human gate stays only for Prod deploys and Terraform applies, and an agent never approves either: no GitHub environment review, no `approve` comment on a Terraform approval issue, no Prod `workflow_dispatch`. On Rahul's Mac the Claude Code auto-mode rules for this live in `~/.claude/settings.json` (`autoMode`), which only Rahul edits; the global `core.hooksPath` hooks there run each repo's `.husky/` hooks, so run `pnpm install --frozen-lockfile --ignore-scripts --store-dir /Volumes/A010/caches/pnpm-store` and `pnpm run prepare` in a fresh clone or worktree before committing (`.npmrc` sets `ignore-scripts=true`, never use `shamefully-hoist`).
- Renovate runs once a month, and security fixes once a week. Check its PR out on the Mac and run `pnpm run check` before merging; it never automerges.

## Delivery rules

- Rules for people and agents: [How we work](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/27328513) and [Reuse first](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/27230233).
- Read only the ticket's **Agent brief** first ([template](https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/26411190): Goal, Files, Done when, Blocked by/Reuses, Model); history and background are in the comments.
- Before you create a ticket, a branch or a helper, search Jira and the Reuse first list, then extend or link what exists.
- Work on a branch named after its Jira ticket, for example `feature/RRDSCRUM-99-demo`; `main` takes only pull requests, and a new check or lint rule fixes every existing violation in the same PR.
- Fetch and rebase on `origin/main` before every push, open draft pull requests, and run the checks locally.
- Fresh Jira chats enter through the Orchestrator workspace launcher (`working-without-claude.md`, RRDPLAT-499, RRDPLAT-509) to reuse warm slots and shared package stores/snapshots rather than creating ad-hoc cold worktrees; stop before editing if no isolated workspace is prepared.
- Push once, after the local gate (`check:push` on `hosted-merge-gate` repos, or `pnpm run check` elsewhere) passes, and merge once `buildproveship-hooks merge-proof` passes on the PR head SHA. Run `pnpm run check:workflow-cost` on `.github/workflows` before adding or changing a workflow.
