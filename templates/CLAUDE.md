# Claude Code instructions

Follow the shared rules in .github/copilot-instructions.md.

@.github/copilot-instructions.md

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
An app takes its colours and components only from `@buildproveship/tokens` and `@buildproveship/ui-web`: no literal colour, no re-declared palette variable and no local copy of a ui-web component. List the app's source globs in `designSystem.paths` in `buildproveship-guardrails.json` and `check:guardrails` fails on any of them. Renovate opens ui-web and tokens updates at once and never automerges them: check each PR out on the Mac, run `pnpm run check`, then merge, so keep up with them.
The check command is `<command>`; it runs `pnpm run check:guardrails` in Cloud CI.

## Git hooks are the gate (all agents)

- Thin local hooks + Cloud CI single source of truth (`RRDPLAT-533`): `pre-commit` runs cached Prettier on staged files + `gitleaks git --staged` (< 3 s), `commit-msg` checks the Jira key (< 50 ms), and `pre-push` blocks direct pushes to `main` and protects immutable release tags (< 2 s on verified `hosted-merge-gate` repos; non-hosted consumers without a required Cloud CI check continue running lock-free local `check` on clean `HEAD` branch pushes until Cloud PR CI + branch protection are enabled, with no `~/.cache/bps-check.lock`).
- Trunk-based development (RRDPLAT-190): `main` is the only long-lived branch. One short-lived branch per Jira ticket (`feature/<KEY>-<n>-<name>`, `bugfix/`, `hotfix/`) merges into `main`; unfinished work hides behind a feature flag. Never create `dev`, `uat`, `prod`, `develop`, `staging` or `release/*` branches. Releases are tags on `main` (`vX.Y.Z` or `<package>@X.Y.Z`) that never move; environments deploy a tag.
- Never bypass a hook: no `--no-verify`, no `git commit -n`, no `HUSKY=0`, no `core.hooksPath` override. Claude Code refuses these commands through `.claude/settings.json`; every other agent (Codex, Copilot, local models) follows the same rule. If a hook fails, fix the cause; if the hook itself looks wrong, stop and say so.
- Merge your own PR only after Cloud CI (`ci / ci`) + `buildproveship-hooks merge-proof` pass and the recursive GitHub Copilot PR review loop is clean (0 findings, 0 unresolved threads). Hold it with the `do-not-merge` label until then. A history-preserving move uses a merge commit (`needs-merge-commit`).
- Renovate runs once a month. Check its PR against green Cloud CI and run targeted local verification before merging; it never automerges.
