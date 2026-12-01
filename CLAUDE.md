# CLAUDE.md — @pamirascent/code-governance

This repo is the one source of the shared ESLint, Prettier, tsconfig and Renovate settings, the
`buildproveship-guardrails` checker and the `buildproveship-code-quality` skill. Every BuildProveShip repo consumes it.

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
An app takes its colours and components only from `@buildproveship/tokens` and `@buildproveship/ui-web`: no literal colour, no re-declared palette variable and no local copy of a ui-web component. List the app's source globs in `designSystem.paths` in `buildproveship-guardrails.json` and `check:guardrails` fails on any of them. Renovate opens ui-web and tokens updates at once and merges them when `ci` is green, so keep up with them.
The check command is `npm run check`; it runs `npm run check:guardrails`, which `pr.yml` enforces on every PR.

## Working here

- Branches are named after their Jira ticket (`feature/RRDPLAT-181-protect-main`); `ci` and pre-push check it (`hooks/branch-name.js`, the same patterns as the step in `reusable-ci.yml`, `reusable-branch-name.yml` and `pr.yml`).
- Git hooks (`.husky/`, from `hooks/`) run on every commit and push. Never use `--no-verify`, never edit a hook to get past it, never push to `main`.
- The skill's source is `skill/buildproveship-code-quality/`. Edit it there, then run `node guardrails/cli.js sync` so
  this repo's own copy under `skills/` matches; consumers get it with `npx buildproveship-guardrails sync` after
  upgrading.
- A new error-level rule (ESLint or guardrails) is a major release; a fix or a narrower rule is a minor or patch.
  Measure a new rule against every consumer repo before releasing it, and list the counts in the PR.
- Release: bump `version`, add a `CHANGELOG.md` entry, merge, push tag `vX.Y.Z` on `main`.
