# @pamirascent/code-governance

One source for the code-quality settings every BuildProveShip repo uses: an ESLint flat config, a Prettier config, a strict
tsconfig base, a Renovate preset, the `buildproveship-guardrails` checker, the `buildproveship-code-quality` skill and the `buildproveship-rules` skill.
Published to GitHub Packages as `@pamirascent/code-governance`.

## Install

Add the scope to the repo's `.npmrc`:

```ini
@pamirascent:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

Keep the environment-variable reference literal in `.npmrc`; never put a token value in the file.

Then install it with its peers. Locally you need a token with `read:packages` (for example `gh auth refresh -s read:packages`
and `export NODE_AUTH_TOKEN=$(gh auth token)`); in GitHub Actions `actions/setup-node` with
`registry-url: https://npm.pkg.github.com` and `NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` is enough, because the package is
public.

```sh
pnpm add --save-dev @pamirascent/code-governance eslint prettier typescript
```

## ESLint

```js
// eslint.config.js
import { defineConfig } from "eslint/config";
import { buildproveship } from "@pamirascent/code-governance/eslint";

export default defineConfig(
  buildproveship({ tsconfigRootDir: import.meta.dirname }), // add `react: true` in React repos
  { ignores: ["generated/**"] }, // repo-specific additions, each with a comment saying why
);
```

| Files             | Rules                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| every JS/TS file  | ESLint `recommended`; unused disable directives are errors; Node globals                                                                  |
| `*.ts`, `*.tsx` … | typescript-eslint `strict-type-checked` + `stylistic-type-checked`, typed through the TypeScript project service                          |
| React (`react`)   | `@eslint-react` recommended (type-checked on TS), `eslint-plugin-react-hooks`, `eslint-plugin-jsx-a11y-x`, browser globals                |
| every JS/TS file  | suppressions: `eslint-disable` needs `-- reason`, no `@ts-ignore`/`@ts-nocheck`, `@ts-expect-error` needs a description, no `.only` tests |
| last              | `eslint-config-prettier`, so formatting is Prettier's job only                                                                            |

Shared rule settings, each with its reason, are in [`eslint.js`](eslint.js): `_`-prefixed unused bindings, `node:test`
calls allowed as floating promises, numbers allowed in template literals.

`@eslint-react` replaces `eslint-plugin-react`, whose 7.x line fails under ESLint 10, and `eslint-plugin-jsx-a11y-x`
(the es-tooling port, rule prefix `jsx-a11y-x/`) replaces `eslint-plugin-jsx-a11y`, whose 6.x line declares ESLint 9 at
most, so `npm ci` refuses it next to ESLint 10. Its hooks rules that duplicate
`eslint-plugin-react-hooks` are turned off, so each hooks problem is reported once.

Every TS file must be in a tsconfig the project service can find. Config files outside every tsconfig can be listed in
`allowDefaultProject`.

## Prettier

```json
{ "prettier": "@pamirascent/code-governance/prettier" }
```

Prettier's defaults (double quotes, trailing commas, 80 columns), spelled out so a Prettier major cannot change them.

## tsconfig

```json
{
  "extends": "@pamirascent/code-governance/tsconfig.json",
  "compilerOptions": { "module": "NodeNext", "outDir": "dist" },
  "include": ["src", "tests"]
}
```

The base sets the strictness and interop options only (`strict`, `noUnusedLocals`, `noUnusedParameters`,
`noImplicitReturns`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, …). Module system, `lib`, `types`, paths and
output stay in each repo because they differ by runtime.

## Renovate

```json
{ "extends": ["github>pamirascent/code-governance"] }
```

Monthly (first Monday of the month before 06:00 Hong Kong time), never automerged: check each PR out on the Mac and run `pnpm run check` before merging. 3-day minimum release age, pinned versions and action digests, grouped
non-major dev updates, one group for lint/format/typecheck tooling, security updates weekly (Monday, never automerged). `@buildproveship/ui-web` and `@buildproveship/tokens` get their own PR at any time and never automerge (check the PR out on the Mac and run `pnpm run check` before merging), so an app does not fall behind the design system. A new `@pamirascent/code-governance` release (package or shared-workflow tag) also opens its own pin PR at once, majors included, and never automerges (RRDPLAT-40). Renovate needs the
[Renovate GitHub App](https://github.com/apps/renovate) installed on the `buildproveship` organisation.

## Local quality gates

Repositories use the full local pre-push check by default. A repository with an enforced GitHub Actions gate can opt into the quick path below. One `prepare` line installs
three [Husky](https://typicode.github.io/husky/) hooks, each a script in [`hooks/`](hooks):

```sh
pnpm add --save-dev @pamirascent/code-governance
pnpm pkg set scripts.prepare="buildproveship-hooks install"
pnpm run prepare # runs prepare when ignore-scripts=true; commit the generated .husky/ files
```

`gitleaks` must be on the PATH (`brew install gitleaks`; in CI use [`install-gitleaks`](.github/actions/install-gitleaks)). `install` does nothing when `CI` or `HUSKY=0` is set. It refuses custom hooks or conflicting Husky files before changing Git configuration or hook contents. Integrate consumer hook behavior deliberately before adopting the shared hooks; fresh installs and recognized generated wrappers can be refreshed.

| Hook         | Runs                                                                                                                                                                                                                                                                                           | Budget  |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `pre-commit` | lint-staged (ESLint `--fix` and Prettier, both with `--cache` in `.cache/`, on staged files only; a repo's own lint-staged config wins over [the shared one](hooks/lint-staged.config.js)), the static guardrails on the staged files, then `gitleaks git --staged`                            | ~10 s   |
| `commit-msg` | the subject must match `^[A-Z][A-Z0-9]+-\d+: ` (any Jira project key, for example `RRDPLAT-104: add hooks`), so the commit shows in the ticket's Development panel                                                                                                                             | instant |
| `pre-push`   | blocks pushes to `main` and a new branch not named after its Jira ticket (`feature/RRDSCRUM-99-demo`); fetches `origin/main` and requires the branch to be rebased on it; then runs the repo's `pnpm run check` unless the hosted opt-in applies. A repo with no `check` script fails the push | minutes |

`pre-push` checks the working tree, so it only accepts the checked-out branch (one branch per push) with no uncommitted
changes to tracked files.

A hook prints how long it took and warns when it is over budget; the warning never fails the push.

Extend a shared hook without a custom `.husky/<hook>` file: list shell commands under
`"buildproveship-hooks": { "pre-push": ["…"], "pre-commit": ["…"] }` in `package.json`. They run first, in order. A custom
wrapper makes `install` refuse (so a fresh worktree never gets `.husky/_`); one that still calls the shared hook is
accepted and left alone.

No agent may bypass a hook. `buildproveship-guardrails sync` writes `.claude/hooks/no-bypass.js` and the hook entry in
`.claude/settings.json` (from [`templates/claude-settings.json`](templates/claude-settings.json)): a Claude Code
`PreToolUse` hook that refuses Bash commands using the hook-skip flags, `git commit -n`, the Husky off switch or a hooks-path
override. It also adds the "Git hooks are the gate" section to `AGENTS.md` and `CLAUDE.md`, which Codex and Copilot read.
`skill-drift` warns (warn-only in 14.1.0) when a repo's copies are missing or differ. A command that only mentions one of
the words, such as a commit message, is refused too: rephrase it. Full E2E is never in a hook: run `npm run check:full`.

To opt in after GitHub enforces a required GitHub Actions check on `main`, add `"hosted-status-check": "<context>"` (for example `"ci / ci"`) under `"buildproveship-hooks"` and a fast `check:push` script on the repository's protected `main`. Any consumer repository can also set `"push-policy": "hosted-merge-gate"` under `"buildproveship-hooks"` so branch pushes that edit or omit `scripts["check:push"]` still run the trusted `check:push` command from `origin/main` while GitHub enforces the required check at merge; without `"push-policy": "hosted-merge-gate"`, editing `scripts["check:push"]` falls back to the full local `check`.

For ordinary branch pushes to GitHub `origin` (including dependency, lockfile, script, and tool-config edits), the hook verifies via `gh api` that `main` enforces the named GitHub Actions check (`integration_id` / `app_id` `15368`) through a repository or organization ruleset or classic branch protection, then runs the quick script without taking the machine-wide full-check lock or recording a full local pass. With `"push-policy": "hosted-merge-gate"`, branch pushes editing `.github/workflows`, `.github/actions`, or `.husky` also stay on `check:push` while server-side required checks, Cloud CI full-suite auto-escalation, and scoped `.github/CODEOWNERS` enforce gate integrity; without `"push-policy": "hosted-merge-gate"`, those gate edits fall back to the full local check. Release tags, missing `gh` access, and unverified rules always keep the full local check. `npx buildproveship-hooks merge-proof [sha]` verifies merge readiness for `HEAD` or `[sha]`: on `hosted-merge-gate` repos it accepts green required Cloud CI (`ci / ci`) on the commit SHA without requiring `~/.cache/bps-prepush-passed`; on local-only repos it checks `~/.cache/bps-prepush-passed`.

`pnpm exec buildproveship-hooks verify` runs `pnpm run check` under the heavy machine-wide check lock.

`pnpm exec buildproveship-hooks run [--tier heavy|light] [--] <cmd> [args...]` runs any standalone command under the machine-wide check lock and below-normal priority (`BPS_CHECK_LOCK_NICE=0` opts out), so competing jobs wait their turn instead of starving Dev on a shared Mac (RRDPLAT-481, RRDPLAT-510):

- **Two-tier locking**: heavy full-suite jobs (`check`, `verify`, `verify-clean`, `test:coverage`, `test:e2e`, `guardrails`, `build`, full `lint`, `pre-push` full check) share a bounded heavy pool (`BPS_CHECK_LOCK_SLOTS`, 1–4, default `1`). Light/fast jobs (`format:check`, changed-file `buildproveship-hooks lint`, single-file tests/lint, `--static` guardrails, or `--tier light` / `BPS_CHECK_LOCK_TIER=light`) use a separate bounded light pool (`BPS_CHECK_LOCK_LIGHT_SLOTS`, 1–6, default `3`) so they do not block behind long heavy runs.
- **Fair FIFO wait queue & hardening**: waiters enqueue an atomic ticket in `<lockDir>.queue` (dead PIDs and stale tickets auto-prune) and print the active holder(s), hold duration, and queue position while waiting. Active locks expire after `BPS_CHECK_LOCK_MAX_HOLD_MS` (default 20 min heavy, 5 min light), clean up on `SIGINT`/`SIGTERM`, and verify ownership before release.

Cheaper CI checks (RRDPLAT-169 to 173):

- `npx buildproveship-hooks lint [eslint args]` is the repo's `lint` script. It keeps ESLint's cache in `.cache/eslint/`
  (add `.cache/` to `.gitignore`). On a pull request
  (`GITHUB_EVENT_NAME=pull_request`) it lints only the files the PR changes against `origin/<base>`, and everything when
  a config, lockfile or tsconfig changed; everywhere else, locally included, it lints everything.
  `BPS_LINT_SCOPE=full|changed` overrides the default.
- A repo that runs ESLint itself (for example one process per TypeScript program) imports `filesToLint(root, process.env, files)`
  from `@pamirascent/code-governance/lint` to apply the same scope, and passes `--cache --cache-location .cache/eslint/
--cache-strategy content`.
- `npx buildproveship-hooks affected tests` prints the test files, and `affected projects <tsconfig…>` the tsconfig
  projects, that a PR's changes can reach through the import graph (TypeScript's own resolver, so `paths` and workspace
  packages count). Import `@pamirascent/code-governance/affected` to build a repo's own `test:affected`.
- Keep `.cache/tsc/` for `tsc --incremental --tsBuildInfoFile .cache/tsc/<name>.tsbuildinfo`.
- Guardrails `tsconfig-copies-base`, `eslint-many-projects` and `check-runs-twice` fail a repo that copies the strict base,
  builds several lint programs, or lists the same `npm run` / `pnpm run` step twice in one script.

`pnpm exec buildproveship-hooks verify-clean` checks committed `HEAD` in a disposable local clone: clean install
(`pnpm install --frozen-lockfile --config.ignore-scripts=false` when `pnpm-lock.yaml` exists, or `npm ci` for npm repos), then `pnpm run check` / `npm run check`. Dependencies and generated
outputs must be produced by those ordinary commands; it does not borrow the caller's `node_modules`, ignored output
or untracked helpers. Paths with spaces are supported. The caller's files and Git configuration are left untouched,
and the temporary clone is removed on normal success or failure. A terminated process can leave its temporary clone.

This explicit verification does not change the faster `verify` or pre-push behavior. It tests committed code, so
uncommitted edits are not included. Normal npm authentication and tool availability still apply. The clone retains
Git history, the caller's fetched `origin/main` and configured hook location; its remote points to the local source clone, not to a hosted
service. Checks requiring other external state or custom bootstrap steps still need their project-specific setup.
The command is not a process sandbox.

### `--no-verify`

`git commit --no-verify` and `git push --no-verify` skip every hook above. **Agents must never use them**, never disable
or edit a hook, and never push to `main`; a failing hook is fixed at its cause. The shared agent rules say so
(`templates/copilot-instructions.md`). A person may use it only to save work in progress on a branch nobody has asked to review, and review still applies.

### CI workflows

`pnpm install --frozen-lockfile --ignore-scripts` (or `npm ci`) installs `@pamirascent/code-governance` from GitHub Packages, so the callers grant `packages: read` and the workflows pass
`github.token` as `NODE_AUTH_TOKEN`. Call these from the repo's own workflows with the templates in [`templates/workflows/`](templates/workflows), pinned to
the full commit sha of a release tag:

- [`reusable-nightly.yml`](.github/workflows/reusable-nightly.yml): the full E2E (`pnpm run check:full`), by hand only (`workflow_dispatch`): E2E runs only during testing cycles and for E2E tickets, never per pull request, on `main` or on a schedule.
- [`reusable-release-npm.yml`](.github/workflows/reusable-release-npm.yml): publishes packages to GitHub Packages from the `release` environment (the owner approves), after `pnpm run check` / `npm run check` and an optional packed-consumer e2e (`package-manager` input selects `pnpm` or `npm`). Caller: `templates/workflows/release-npm.yml`.
- [`reusable-deploy-pages.yml`](.github/workflows/reusable-deploy-pages.yml): builds a static site and deploys it to Cloudflare Pages (the coming-soon site). Caller: `templates/workflows/deploy-pages.yml`, passing the two Cloudflare secrets by name.
- [`reusable-buildproveship-deploy.yml`](.github/workflows/reusable-buildproveship-deploy.yml), [`reusable-terraform.yml`](.github/workflows/reusable-terraform.yml) and [`reusable-production-users.yml`](.github/workflows/reusable-production-users.yml): the BuildProveShip build and server deploy, a cloud-platform Terraform plan or apply, and Production sign-in account management. Every job runs in a GitHub environment and AWS comes from the environment's OIDC role. A Terraform `apply` plans, opens an approval issue and ends; the owner's own `approve` comment on it (typed by him, not posted through a GitHub App) starts a run that plans again and applies only if the plan is the one he approved, so no runner waits and there is no time limit (the caller's `scripts/terraform-approval.sh`). A UAT plan that the caller's `scripts/terraform-plan-risk.sh` calls safe (no delete or replace, nothing security-sensitive) applies at once with no issue; any other verdict asks the owner. Callers (continuous-deployment): `templates/workflows/buildproveship-deploy.yml`, `terraform.yml` and `production-users.yml`, passing each secret the reusable workflow declares by name (`secrets: inherit` does not cross organizations) and the job's permissions. The reusable workflow checks out the caller, so the caller's `scripts/` are used.
- [`reusable-buildproveship-release.yml`](.github/workflows/reusable-buildproveship-release.yml): when a merge to buildproveship's `main` raises `package.json` `version` to an untagged X.Y.Z, tags `vX.Y.Z` on that commit and starts continuous-deployment's UAT deploy of it, so no one pushes a tag or starts the UAT deploy by hand; Production stays the owner's tap. Caller: `templates/workflows/buildproveship-release.yml`, with repository secrets `DEPLOY_APP_ID` and `DEPLOY_APP_PRIVATE_KEY` (a GitHub App on continuous-deployment with Actions read and write).
- [`reusable-attested-publish.yml`](.github/workflows/reusable-attested-publish.yml): publishes a package to GitHub Packages from another repository's attested release tarball, after verifying the attestation, package name and version (package-publisher). Caller: `templates/workflows/attested-publish.yml`.
- [`quality-scan.yml`](.github/workflows/quality-scan.yml): reusable multi-language quality and security scanner (`pamirascent/code-governance/.github/workflows/quality-scan.yml@<sha>`), pinned via `code-governance-ref`, running the TypeScript scanner engine (`src/quality-scan-cli.ts`), Semgrep rules (`rules/semgrep/`), default gate (`gates/default.json`), and hash-locked scanner pins (`scanners/`). Exports the scanner/import modules (`./customer-scan`, `./eslint-adapter`, `./prettier-adapter`, `./scan-report`, `./quality-gate`, etc.) and CLIs (`pnpm run quality:scan`, `pnpm run scan:committed`, `pnpm run import:report`). See [docs/language-profiles.md](docs/language-profiles.md) and [docs/scanner-licensing.md](docs/scanner-licensing.md).
- `secret-expiry.yml` and `infra-drift.yml` are this repo's own weekly alerts; no other repo needs them, so they are not reusable.
- [`templates/copilot-setup-steps.yml`](templates/copilot-setup-steps.yml): the Copilot coding agent's environment
  installs Node, dependencies and the pinned, checksum-verified `gitleaks` prerequisite through the [shared action](.github/actions/install-gitleaks).
  The copied workflow includes an immutable installer reference; the rollout renderer substitutes the already-selected Config release SHA.
  Both paths install the scanner once. The agent rules tell it to run `npx buildproveship-hooks verify` before it opens a pull request.

There is no shared pull-request CI (owner CI decision, 1 Dec 2026, RRDPLAT-187): `reusable-ci.yml`, `route-runner.yml`, `reusable-branch-name.yml`, `classify-changes.yml` and the `templates/workflows/pr.yml` caller were removed in 14.0.0, with the runner router, its GitHub App secrets and the `-paused` label convention. The pre-push hook on the owner's Mac is the gate; merge once it has passed. Callers pinned the removed workflow by SHA, so they keep working until they delete their own `pr.yml`. The E2E workflow never runs for pull requests, on `main` or on a schedule.

Owner ruling (1 Dec 2026): every repo keeps only thin callers (`uses: pamirascent/code-governance/.github/workflows/<name>.yml@<sha>`, each declared secret passed by name where needed, since `secrets: inherit` does not cross organizations, no `steps:`); a real difference becomes an input of the reusable workflow. The `thin-workflows` guardrail warns about a consumer job with its own steps (`copilot-setup-steps.yml`, which GitHub requires to have steps, and this repo are exempt). `rollout.js` does not rewrite a repo's existing workflows (they need review): copy the template and pin the sha by hand.

## Guardrails and the code-quality skill

Agents and vendors also read [docs/defects-we-dont-create.md](docs/defects-we-dont-create.md) (the defect classes to avoid) and write tickets with [docs/ticket-template.md](docs/ticket-template.md). Past defects and the guards that stop them are in [docs/findings/](docs/findings/README.md).

`buildproveship-guardrails` is the mechanical half of the
[`buildproveship-code-quality` skill](skills/buildproveship-code-quality/SKILL.md), which encodes the 191 findings of the
18 Nov 2026 cross-repo review. Run it from the repo root:

```sh
pnpm exec buildproveship-guardrails            # static rules + knip + jscpd; what pr.yml runs (wrap it in pnpm run check:guardrails)
pnpm exec buildproveship-guardrails --static   # static rules only
pnpm exec buildproveship-guardrails sync       # copy both skills to skills/ and their stubs to .claude/skills/
pnpm exec buildproveship-guardrails baseline   # allow entries for today's findings, reasons left empty
```

The rules, the allowlist format (`buildproveship-guardrails.json`, validated by
[`guardrails/config.schema.json`](guardrails/config.schema.json)) and the AGENTS.md block are in
[the checks reference](skills/buildproveship-code-quality/references/checks.md). The skill's repo copy must equal the
published one (`skill-drift`), so it changes only here. Inside this repo, [`.agents/skills.json`](.agents/skills.json) registers `skills/` for Antigravity workspace discovery without duplicating skill files.

## Design and product rules

The [`buildproveship-rules` skill](skills/buildproveship-rules/SKILL.md) is the shared memory of the owner's decisions:
rules for all work, the design rules and one file per product. Every agent loads it (Claude, Codex and ChatGPT,
Copilot, local models, the product's Bedrock agents), `sync` copies it into each repo, and `skill-drift` checks the copy
and the AGENTS.md and CLAUDE.md pointers. The shared `commit-msg` hook fails a commit that changes a decision record
(`approvals.md`, `decisions.json`, an ADR under `docs/decisions/` and the like) unless its message says
`Rules: updated <ref>` or `Rules: no change (<reason>)`.

## Shared test setup

For the WebdriverIO and Playwright frameworks (appium2, UPF); synthetic values only, no secrets.

- `@pamirascent/code-governance/dotenv`: `loadEnv({ path?, processEnv? })` reads a `.env` file into `process.env` (dotenv; values already set win; a missing file is fine) and returns what the file held.
- `@pamirascent/code-governance/allure`: `allureReporter(options?)` returns the `["allure", { outputDir: "allure-results", ...options }]` reporter tuple: `reporters: ["spec", allureReporter()]`. The repo installs `@wdio/allure-reporter` itself.
- `@pamirascent/code-governance/templates/AGENTS.md`, `CLAUDE.md` and `copilot-instructions.md`: the shared agent rule files (test classification, design before implementation). Copy them into the repo once, then add repo-specific rules above the shared sections; fill in the check command in the AGENTS.md and CLAUDE.md code-quality block.

## Security scanners

`.github/actions/security-scan` runs gitleaks (full git history), trivy fs (vuln, secret, misconfig; HIGH and CRITICAL,
fixed only), semgrep (`p/default`) and zizmor on demand. It runs on Linux x64 and on macOS arm64 (the self-hosted
`rr-local` runner; python3 must be installed for semgrep) and picks the pinned, checksum-verified binary by `runner.os` and
`runner.arch`. Run it from a workflow of the repo's own (the shared PR CI is gone), for example:

```yaml
security:
  runs-on: ubuntu-24.04 # a self-hosted repo: [self-hosted, rr-local]
  timeout-minutes: 15
  steps:
    - uses: actions/checkout@<sha> # same pin as the other jobs
      with:
        fetch-depth: 0
        persist-credentials: false
    - uses: pamirascent/code-governance/.github/actions/security-scan@<full commit sha of the release tag>
```

Existing findings go in a baseline in the consumer repo, never a switch-off:

- gitleaks: `.gitleaks-baseline.json` (`gitleaks git --report-path .gitleaks-baseline.json --redact` once; review each
  entry first, a live secret is rotated, not baselined).
- trivy: `.trivyignore`, one id per line with a reason comment above it.
- semgrep: a tracked TypeScript file that uses `satisfies` as an identifier fails the scan (Semgrep skips such lines without failing); rename the identifier. Other findings take an inline `nosemgrep: <rule-id> -- reason` comment on the line.
- zizmor: `.github/zizmor.yml` with `rules.<id>.ignore` entries and a reason comment each.

## Python

Python repos cannot consume the ESLint config; observability keeps the equivalent ruff and `mypy --strict` settings in
its own `pyproject.toml`, runs vulture and pip-audit, uses the same Renovate preset, and runs `buildproveship-guardrails`
through `npx` for the language-neutral rules (legacy markers, README history, skill drift, jscpd).

## Rollout planning

`node scripts/rollout.js --dry-run --repo <name>` reviews a consumer against this repository's shared workflow
templates. An existing managed workflow can update its pinned shared release while retaining its triggers,
permissions, runner and setup. A PR-only caller stays PR-only. Missing workflows use the shared templates.

Custom jobs, setup, inputs or permissions require governance review before migration; the planner reports the
conflicting path and proposes no changes or hook installation for that consumer. Additional PR workflows and
private workflows needing runner migration also require review. Other workflows are never rewritten incidentally.
`--apply` refuses these warnings before modifying the checkout, installing dependencies or creating a PR.
First establish which checks are necessary and verify their coverage in the shared workflow or explicit shared
inputs. A similar job name is not evidence that a check is redundant.

For a later rollout attempt, inspect the previous attempt first, then select a fresh branch with
`--branch <name>` on either task. The dry run prints the selected branch. The default task branch is unchanged.
An existing open PR on the task’s default or selected branch is reported without changes, so a fresh attempt does
not duplicate active work. A closed PR or an orphan branch on the selected branch still
stops the apply. The tool never resets, force-pushes, reopens or overwrites that branch. Branch names are validated
by Git, and `main` and checkout-history shorthand are rejected before remote operations.

## Releasing

Bump `version` in `package.json` and add a `CHANGELOG.md` entry in the pull request, then merge it. The Release
workflow runs when a merge to `main` changes `package.json`: if `vX.Y.Z` is not tagged yet, it runs `pnpm run check`,
creates the tag on the merged commit and publishes with the workflow's `GITHUB_TOKEN`. Nobody pushes a release tag by
hand (RRDPLAT-40). If a release fails, fix the cause and use "Run workflow" on `main`. Use semver: a new error-level
rule is a major release.

## Licence

Apache-2.0. See [LICENSE](LICENSE).

### Check duplication on a GitHub PR merge result

Run the trusted `buildproveship-guardrails merge-duplication REMOTE PR BASE_SHA HEAD_SHA MERGE_SHA`
command in a disposable, unprivileged runner. Supply the repository URL and the three full commit IDs
from a trusted GitHub snapshot of a pull request targeting main. Give the scan no write token,
deployment credentials or secrets. For private repositories an isolated read-only mirror must
carry up-to-date main, PR head and GitHub-generated merge refs. The check fetches the merge ref,
verifies both parents, and runs the installed jscpd against its tree with the base's guardrails policy.
The merge-only scan disables Git ignore files and fails on an empty scan. It rejects
root or nested `.ignore` and `.jscpd.json` files. Existing inline suppression is accepted
only in a byte-identical file at its trusted base path. Changing such a file requires
removing the suppression or independent policy review. Missing or stale refs fail the check. A pass applies only to the printed merge SHA.

This opt-in command issues no merge or status update. To enforce it, the repository owner must
authorize a server-side required check with strict up-to-date semantics, bound to the tested result
and refreshed on every base or head change. A local pass alone cannot authorize a later merge.
