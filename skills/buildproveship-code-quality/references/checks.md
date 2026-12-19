# What CI checks, and how to adopt it

`buildproveship-guardrails` and the shared ESLint config ship in `@pamirascent/code-governance` (one source for every repo).
Hosted repos run them in GitHub Actions Cloud CI (`pnpm run check`) enforced by GitHub Branch Protection (`RRDPLAT-533`), where local hooks stay thin (`pre-commit`: cached Prettier + `gitleaks`; `pre-push`: block `main` + immutable release tags); non-hosted repos still run lock-free local `check` on push until Cloud PR CI is enabled. Merge once the required Cloud CI check (or verified local check) and Copilot PR review pass. Agents may merge their own PR then.
GitHub still blocks pushes to `main` and force pushes.

## Commands

```sh
pnpm exec buildproveship-guardrails            # every check (what `pnpm run check` runs): static rules, knip, jscpd
pnpm exec buildproveship-guardrails --static   # the fast file rules only
pnpm exec buildproveship-guardrails sync       # sync canonical skills to skills/ + configured skills.include and clean duplicate .claude/skills/ copies
pnpm exec buildproveship-guardrails sync --pack agents --skills buildproveship-design-guardrails  # opt-in skill packs/skills
pnpm exec buildproveship-guardrails baseline   # print allow entries for today's findings (reasons left empty)
```

Each repo wraps the first in `pnpm run check:guardrails` and runs it from its check command. For Python repos,
install the current published `@pamirascent/code-governance` as a dev dependency using
[the package README's registry setup](https://github.com/pamirascent/code-governance#install), commit the resulting
caret range and lockfile, and run `pnpm exec buildproveship-guardrails` next to ruff, `mypy --strict`, vulture and pip-audit.

## Rules

| Rule                                 | Fails on                                                                                                                                                                                                                       | Findings                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `dependency-source`                  | git/GitHub/SHA/tarball/URL/`file:`/`link:` specs in any package.json or lockfile; `@buildproveship/*` not `^x.y.z`                                                                                                             | RR-15, TDM-12, UPF-16, FUI-04 |
| `unpublished-internal-dependency`    | `@buildproveship/*` from git, a tarball, or a local or `dist/` folder through an `npm:` alias or `overrides`; a lockfile link outside the repo or a release-tarball `resolved`                                                 | Nov 2026 review               |
| `tsconfig-private-path`              | tsconfig/jsconfig `paths` targets in `dist/` or `node_modules`                                                                                                                                                                 | RR-14, RPT-08, UPF-14         |
| `tsconfig-not-strict`                | `strict`, `noImplicitAny`, `strictNullChecks` … set to `false`                                                                                                                                                                 | standard 2                    |
| `tsconfig-copies-base`               | a tsconfig whose `extends` chain does not reach `@pamirascent/code-governance/tsconfig.json`, or that restates three or more options the shared base sets                                                                      | RRDPLAT-169                   |
| `tsconfig-overlap`                   | two or more tsconfigs whose `include`/`files` own the same source file (warning in 14.33.0)                                                                                                                                    | RRDPLAT-150                   |
| `duplicate-typecheck`                | a package script that runs `tsc` on the same tsconfig more than once (warning in 14.33.0)                                                                                                                                      | RRDPLAT-150                   |
| `generated-ts-in-program`            | generated non-declaration `.ts` source included in a tsconfig program (warning in 14.33.0)                                                                                                                                     | RRDPLAT-150                   |
| `memory-budget`                      | `--max-old-space-size` exceeding `memoryBudget.maxOldSpaceSizeMb` (default 4096 MB; warning in 14.33.0)                                                                                                                        | RRDPLAT-150                   |
| `eslint-many-projects`               | an `eslint.config.*` that lists two or more tsconfigs in `project` (one TypeScript program each, all live in one process)                                                                                                      | RRDPLAT-144, RRDPLAT-169      |
| `check-runs-twice`                   | a script that lists the same `npm run` / `pnpm run` step twice                                                                                                                                                                 | RRDPLAT-145, RRDPLAT-173      |
| `test-concurrency`                   | a `node --test` script without `--test-concurrency` (default is one file at a time on a 2-vCPU runner)                                                                                                                         | 30 Nov 2026                   |
| `bare-get-by-label`                  | `getByLabel("Password")`, `"Email"` or `"Name"` without `{ exact: true }`                                                                                                                                                      | 30 Nov 2026                   |
| `diff-without-merge-base`            | `git diff origin/main HEAD` or `main..HEAD` (two tips): use `main...HEAD`, the merge base                                                                                                                                      | RRDPLAT-180                   |
| `thin-workflows`                     | a workflow job with its own `steps:` (or a `uses:` outside `pamirascent/code-governance/.github/workflows/`): call a governance reusable workflow and keep a thin caller; warning in 14.2.0                                    | RRDPLAT-187                   |
| `workflow-missing-concurrency`       | a `pull_request` workflow lacking `concurrency` with `cancel-in-progress: true`; warning in 14.25.0 (hard-fails in `check-workflow-cost`)                                                                                      | RRDPLAT-531                   |
| `workflow-cross-org-secrets-inherit` | a job calling a cross-org reusable workflow (`pamirascent/code-governance`) with `secrets: inherit`; warning in 14.25.0 (hard-fails in `check-workflow-cost`)                                                                  | RRDPLAT-531                   |
| `workflow-cache-key-sha`             | a package-manager store `actions/cache` key containing `github.sha` or `github.run_id`; warning in 14.25.0 (hard-fails in `check-workflow-cost`)                                                                               | RRDPLAT-531                   |
| `workflow-uncached-install`          | a hosted job running `pnpm install` or `npm ci` without lockfile-keyed package-manager caching; warning in 14.25.0 (hard-fails in `check-workflow-cost`)                                                                       | RRDPLAT-531                   |
| `package-manager-pin`                | root `package.json` with a lockfile missing an exact `packageManager` pin matching that lockfile (warning in 14.33.0)                                                                                                          | RRDPLAT-278                   |
| `workflow-missing-security-scan`     | repo with `pull_request` workflows missing a security-scan / `quality-scan.yml` / `gitleaks` step (warning in 14.33.0)                                                                                                         | RRDPLAT-278                   |
| `workflow-missing-guardrails`        | repo with `package.json` and `pull_request` workflows missing a `buildproveship-guardrails` / `check` step (warning in 14.33.0)                                                                                                | RRDPLAT-278                   |
| `build-in-node-modules`              | scripts with `--prefix node_modules/…`, `cd node_modules`, `tsc -p node_modules/…`                                                                                                                                             | TDM-11, RPT-15                |
| `copied-schema-primitive`            | the reference regex anywhere; UUID and 64-hex digest regexes in repos that depend on test-management                                                                                                                           | TM-07, TM-16, TDM-07          |
| `copied-canonical-digest`            | a local `canonical()`, `canonicalJson`, `stableStringify` …                                                                                                                                                                    | TM-06, TDM-21                 |
| `copied-jwt-verifier`                | `jwtVerify`, `createRemoteJWKSet`, `jsonwebtoken`, `jwks-rsa`, PyJWT                                                                                                                                                           | TM-18, TDM-06                 |
| `hand-written-archive-parser`        | `inflateRaw`/`inflateRawSync` or a ZIP local-file-header signature in source (use `fflate` or `yauzl`)                                                                                                                         | RR-08                         |
| `hand-written-xml-parser`            | a regex with a negated `>` class or lazy wildcard between tag-shaped text, in a literal or `RegExp` string (use `fast-xml-parser` or `sax`)                                                                                    | Nov 2026 review               |
| `legacy-path-name`                   | a tracked file or folder named `v1`, `legacy` or `compat`; generated sources and `contractPaths` entries are exempt                                                                                                            | Nov 2026 review               |
| `legacy-guardrails-config`           | legacy pre-rebrand guardrails config filename superseded by `buildproveship-guardrails.json` (warning in 14.33.0)                                                                                                              | RRDPLAT-460                   |
| `copied-wcag-contrast`               | the sRGB luminance coefficients or linearisation constants                                                                                                                                                                     | RPT-11                        |
| `runtime-assert`                     | a Python `assert` statement outside test files (removed by `python -O`; use `if not …: raise`)                                                                                                                                 | SonarCloud, 20 Nov 2026       |
| `hardcoded-tmp`                      | a literal `"/tmp"` string in non-test source (publicly writable; use `mkdtemp`); allowlistable with a reason, e.g. a path inside a container                                                                                   | SonarCloud, 20 Nov 2026       |
| `legacy-marker`                      | `@deprecated`, `legacy`, backwards-compat, compat layer/shim/alias, `shim`, `TODO remove`                                                                                                                                      | RR-03, RR-04, TM-11, UPF-01   |
| `skipped-test`                       | `.skip(`, `.todo(`, `xit(`, `{ skip: true }` in test files                                                                                                                                                                     | standard 2                    |
| `eslint-rule-off-without-reason`     | a rule set to `off`/`warn`/`0` in eslint.config without a comment on it or above its group                                                                                                                                     | UPF-03, UA2-06                |
| `ts-nocheck`                         | `@ts-nocheck` directive suppressing type-checking across an entire JS/TS file (warning in 14.33.0)                                                                                                                             | RRDPLAT-323                   |
| `unexplained-any`                    | explicit `any` type in TypeScript without a reason on the same line or line above (warning in 14.33.0)                                                                                                                         | RRDPLAT-323                   |
| `python-suppression-without-reason`  | `# type: ignore` or `# noqa` in Python without a reason (warning in 14.33.0)                                                                                                                                                   | RRDPLAT-323                   |
| `e2e-test-classification`            | `*.e2e.test.*` missing `// Test classification: e2e` or declaring `integration`/`unit`/`component`/`contract` (warning by default; opt-in error via `enforce`)                                                                 | PR #1167, #1171, RRDPLAT-608  |
| `component-test-realtime-wait`       | `setTimeout` / `sleep` real-time wait inside a `*.component.test.*` file; use fake timers or observable UI/promise assertions (warning by default; opt-in error via `enforce`)                                                 | PR #1173, #1176, RRDPLAT-608  |
| `ci-curl-unpinned-bearer`            | CI script (`Jenkinsfile*`, `.sh`, `.yml`) sending `Authorization: Bearer` to a parameter-controlled `curl` URL without `--disable --globoff` and pinned HTTPS host validation (warning by default; opt-in error via `enforce`) | PR #1172, RRDPLAT-608         |
| `unbounded-replay-cache`             | uncapped in-memory `Map`/`Set` cache or replay store in a long-lived handler without `.delete()`, `.clear()`, or `.size` capacity enforcement (warning by default; opt-in error via `enforce`)                                 | PR #1172, RRDPLAT-608         |
| `non-atomic-config-write`            | direct live-config `writeFile` overwrite without temp+rename, pre-delete before replace, or moving live originals before recording rollback paths (warning by default; opt-in error via `enforce`)                             | PR #1174, RRDPLAT-608         |
| `tracked-ds-store`                   | a `.DS_Store` in the git index (`git ls-files`), at any depth; untracked or ignored ones pass                                                                                                                                  | standard 7                    |
| `tracked-build-output`               | a tracked `dist/` or `build/` folder at any depth (one finding per folder, from `git ls-files`)                                                                                                                                | Nov 2026 review               |
| `oversized-source-file`              | a non-generated source file (JS/TS/Python) over the line limit (default 1,000; `fileLength.maxLines`); `generated/`, `generated.*`, `*.generated.*`, `*.gen.*`, `*.min.js` and `fileLength.generated` globs do not count       | Nov 2026 review               |
| `readme-dated-history`               | README headings with a date or a ticket key; "Status as of <date>" lines                                                                                                                                                       | TDM-20, RPT-17, OBS-17        |
| `skill-drift`                        | this skill or `buildproveship-rules` differs from the published copy; AGENTS.md/CLAUDE.md missing or not pointing to both                                                                                                      | UA2-21                        |
| `check-mode-untested`                | a JS/TS script that takes `--check` and writes files, when no test file names it and passes `--check`                                                                                                                          | RRDPLAT-165, P1               |
| `unrun-test-file`                    | a `*.test.*`/`*.spec.*` file no package script path or glob (compiled `dist/` globs count for their sources), Vitest `include`, Jest `testMatch`, Playwright `testDir`, `node --test` default or test-runner script covers     | RRDPLAT-165, P11              |
| `build-prerequisite`                 | a script running a test runner, preview or static server over `dist/`/`build/` (or a Playwright `webServer` that serves it) that neither builds nor has a `pre` script that builds                                             | RRDPLAT-165, P12              |
| `duplicated-long-literal`            | a string literal over 80 characters already written elsewhere in the repo's JS/TS (generated files, fixtures and `.d.ts` aside)                                                                                                | RRDPLAT-165, P13              |
| `broken-markdown-link`               | a relative Markdown link (outside code, `CHANGELOG.md`, `docs/history/`, templates and generated docs) to a path that is not in the repo                                                                                       | RRDPLAT-165, P18              |
| `doc-version-mismatch`               | a version in Markdown for the repo's own package or a dependency with a different major (or minor below 1.0) than package.json                                                                                                 | RRDPLAT-165, P17              |
| `unused-allow`                       | an allowlist entry that matches nothing, or whose `max` is higher than today's count                                                                                                                                           | —                             |
| knip                                 | unused files, exports, dependencies; unlisted dependencies and binaries                                                                                                                                                        | TDM-17, RPT-19, UA2-04/05     |
| jscpd                                | duplicated JS/TS/Python above 1% (no repo may allow more)                                                                                                                                                                      | RR-17, TM-23, UPF-15          |

Shared ESLint (`@pamirascent/code-governance/eslint`), on every JS and TS file:

| Rule                                                     | Fails on                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------- |
| `@eslint-community/eslint-comments/require-description`  | an `eslint-disable*` comment without `-- reason`                        |
| `@eslint-community/eslint-comments/no-unlimited-disable` | `/* eslint-disable */` that names no rule                               |
| `@typescript-eslint/ban-ts-comment`                      | `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error` without a description   |
| `no-only-tests/no-only-tests`                            | `describe.only`, `it.only`, `test.only` …                               |
| `reportUnusedDisableDirectives`                          | a disable comment that no longer suppresses anything                    |
| `no-restricted-syntax` (own keys)                        | `key in object` with a non-literal key (use `Object.hasOwn` or a `Map`) |
| `no-restricted-syntax` (React caller props)              | a fixed `className`, `style` or `aria-*` id after a JSX spread          |

## The allowlist: `buildproveship-guardrails.json`

A finding that is correct here (the owning repo defines the primitive; the consumer of compatibility code is named)
goes in the repo's `buildproveship-guardrails.json`, never in an inline comment:

```json
{
  "$schema": "./node_modules/@pamirascent/code-governance/guardrails/config.schema.json",
  "allow": [
    {
      "rule": "copied-schema-primitive",
      "path": "src/reference-schema.ts",
      "max": 1,
      "reason": "test-management owns the reference primitive; this is the one definition the schema/v1 export serves"
    }
  ]
}
```

- `enforce` lists warn-only rule names promoted to `error` severity for that repo (checked by CI and allowlistable via `allow`).
- `reason` is required (at least 20 characters, not "TODO"/"pre-existing"/"baseline"). For legacy code it names the
  current consumer; for a known finding it names the finding ID that tracks its removal.
- `max` makes the entry a ratchet: more findings than `max` fail, fewer ask you to lower it.
- `match` narrows an entry to lines containing that text.
- An entry that matches nothing fails (`unused-allow`), so the list only shrinks.
- jscpd fails above 1% duplication, and no repo can set a higher `jscpd.threshold` (owner decision, 25 Nov 2026,
  RRDSCRUM-662). There is no jscpd ignore list: fix duplication by extracting the shared code. Generated sources (the
  built-in `generated/`, `generated.*`, `*.generated.*`, `*.gen.*`, `*.min.js` globs and `fileLength.generated`) are not
  counted.
- `knip.enabled: false` needs a `reason`.
- `fileLength.maxLines` above 1000 needs a `reason`; each `fileLength.generated` entry is `{ "path": "<glob>", "reason": "<what writes the file>" }`.
  A lower limit needs no reason.

Adding an allowlist entry, raising `max` or a threshold, or turning a rule off is weakening a guard: do it only with
the owner's agreement, and say so in the PR.

## Rules block for AGENTS.md and CLAUDE.md

Every repo's `AGENTS.md` and `CLAUDE.md` carry this block (with the repo's check command):

```markdown
## Code quality (all changes)

Follow `skills/buildproveship-code-quality/SKILL.md` before writing code and before saying a change is done: no legacy
or compatibility code without a named consumer; search npm, the SDK, the framework or the CLI before writing a
helper; import shared code from `@buildproveship/test-management`, TDM `dev-fixtures`, `@pamirascent/code-governance`,
`@buildproveship/ui-web` or `@buildproveship/tokens`, never copy it; depend on published `^` versions only; never weaken
a lint rule, test or guard to go green, and give every disable comment a reason; READMEs describe today's code.
The check command is `<command>`; it runs `pnpm run check:guardrails` in Cloud CI.
```

## Wave 2 verification (RRDPLAT-612)

The four syntax rules warn by default. Add their IDs to `enforce` to make them errors. Review the remaining behavior manually. For credentialed curl, reject insecure TLS, revalidate after appends and across function boundaries, and check Jenkins credentials against `ciCurl.allowedHosts`.

- AR-014 / BPS-LESSON-011 — `then-two-arg-mount-handler`. Reject import and render separately under strict CSP and verify the fallback in both cases.

- AR-015 / BPS-LESSON-012 — Manual review. Expire a sender across rollover, reclaim once and reject stale settlement.

- AR-016 / BPS-LESSON-013 — `catch-all-client-error-status`. Inject a database outage and a malformed request. Only the malformed request should receive 400.

- AR-017 / BPS-LESSON-014 — `non-canonical-digest-stringify`. Permute object keys, replay a delivery and reject a tampered signature.

- AR-018 / BPS-LESSON-015 — Manual review. Reject a stale commit, global endpoint and missing human decision independently.

- AR-019 / BPS-LESSON-016 — `sync-revoke-object-url`. Exercise each audience, click Retry and verify download completion before cleanup.

- AR-020 / BPS-LESSON-017 — Manual review. Compile exhaustively and test rollback with one transaction owner and observable completion.

## Test-first and reuse checks

| Rule                    | Coverage                                                                                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `classified-test`       | Changed JS/TS test and spec files in `buildproveship-guardrails pr` need all four header lines.                                                                                                                                         |
| `scenario-case`         | English .feature Scenario and Scenario Outline titles start with [PAY-1], followed by ordered Given, When, Then steps. Link each ID both ways to a literal test() or it() title in an acceptance directory or .acceptance.test.ts file. |
| `official-sdk`          | Check production JS/TS for cloud CLI calls, manual OAuth, token decoding, vendor HTTP, custom parsers, schema comparisons, routing and encryption.                                                                                      |
| `retired-brand-literal` | Read product names, domains and resource prefixes from brand configuration. The rule checks production JS/TS strings, template fragments and JSX text.                                                                                  |

Run static checks first in warning mode. After reviewing results, add individual names to `enforce` in buildproveship-guardrails.json.
Pin approved exceptions to rule, path, match, max and a reason. Keep header corrections in changed tests.
Adopt templates/workflows/test-first.yml after upgrading. The opt-in PR command requires full Git history,
and a pull_request event on stdin (redirect from "$GITHUB_EVENT_PATH"). For JS/TS logic it requires a preceding named test commit and a changed test file.
Review the actual red output and coverage yourself. History alone cannot prove a failure or the requester's agreement.

## Wave 8 and 9 policy ledger

**AR-096 · Always-Free Non-Blocking Coordinator Rule.** Keep the coordinator available for decisions,
routing and integration. Assign long-running checks, polling and evidence collection to the owning lane.
Record the owner, current head, next checkpoint and blocker. Release the coordinator immediately.
Return with results or a decision request. A waiting lane never reserves the coordinator.

**AR-087** warns through `affected-tests-only` on direct full checks in routine YAML steps.
Select affected suites and run them through `checked-test.mjs 900 -- <command>`. The wrapper limits
elapsed time and does not select affected suites. Dedicated release, nightly and RC workflow filenames
are outside this routine check. Use `enforce` to promote the warning. All other checks below are errors.

| Policy               | Rule IDs                                                                                            | What the checker inspects                                                                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DR-130 / AR-095      | `v8-no-root`                                                                                        | CSS and SCSS below packages/ui-web/src/v8. Use .bps-ui-v8 or html.bps-ui-v8.                                                                                |
| AR-095               | `shell-strict-csp`                                                                                  | Shell, auth and portal markup, JSX and static HTML strings. Use classes, escaped children and external scripts.                                             |
| AG-34                | `community-name`                                                                                    | UI, copy and documentation. Use Community or Community Labs.                                                                                                |
| AG-35                | `peer-grade-copy`                                                                                   | User-facing phrases. Give a concrete next action in neutral language.                                                                                       |
| PG17                 | `pg17-migration-name`, `pg17-force-rls`, `pg17-no-database-create`, `pg17-no-public`, `pg17-schema` | Use YYYYMMDDHHMMSS_scope_seq.sql. Force RLS on each new tenant table in the same migration. Limit grants and schema creation.                               |
| AR-088 / Decision 46 | `owner-internal-only`                                                                               | Singularity and Founder OS manifests and route registrations need an explicit OWNER_INTERNAL_ONLY gate on each entry. Reject public or anonymous overrides. |

In buildproveship-guardrails.json the optional `wave89` object accepts arrays of strings.
`v8Paths`, `shellPaths` and `copyPaths` add repository-relative globs. `denyPhrases` adds literal
case-insensitive phrases. `allowedSchemas` replaces the default list of just public.
`ownerGates` adds reviewed equivalents of the owner gate. Verify authorization at runtime separately.

For a historical label put a standalone comment immediately above its line, for example
`<!-- migration-note: former display name in archived export -->` or `// historical: archived label`.
No config exemption exists for AG-34. A CSP exception requires the exact file path, a matching
substring, max of 1 and a specific reason. Neither rule receives automatic baseline entries.

### Decision coverage outside the shared scanner

| Decision | Policy                 | Downstream evidence still required                                                                                        |
| -------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 43       | AR-085                 | Validate manifest shape, unique routes and generated registry in the product workspace. AR-084 checks production imports. |
| 44       | AR-086                 | Run the clean export gate and retain handover evidence.                                                                   |
| 47       | AR-089                 | Verify hosted CI tiers, shard allocation and deployment timing. AR-087 covers routine commands only.                      |
| 48       | AR-090                 | Verify SaaS readiness and recovery drills. The SQL checks cover migration text only.                                      |
| 49–51    | AR-091, AR-092, AR-093 | Exercise the design critic, redesign engine and flow auditor. AR-088 covers their private routes.                         |
| 52       | AR-094                 | Keep regional membership and partner onboarding parked until the post-pilot decision.                                     |

## AR-097 to AR-103 guards

| Policy | Rule IDs                                | What the checker inspects                                                                                                                          |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| AR-098 | `dockerfile-node-heap-floor`            | Dockerfiles (per stage) and `tsconfig.portal.json` package scripts must allocate at least `6144` MB via `--max-old-space-size`.                    |
| AR-099 | `cutover-probe-origin-verify`           | Cutover/deploy/release probes targeting gateway `:3001` must pass `X-Origin-Verify` (or probe internal loopback `:33101`).                         |
| AR-100 | `spending-currency-and-banner-contract` | Financial/Admin UI views reject spaced currency decimals (`US$1 . 44`) and red/error banners on `Google AI Ultra` sources.                         |
| AR-101 | `workflow-uses-sha-and-allowlist`       | Every third-party `uses:` action in `.github/workflows/*.yml` requires a 40-char SHA pin and org allowlist match (`ar097.allowedWorkflowActions`). |
| AR-103 | `audit-anti-repeat-section`             | Every `audit.md` must include `## Anti-Repeat Prevention` proving root-cause class, regression test, and `AR-xxx` / CI guard.                      |

`AR-097` (fast `<60s` static/security CI parity before PR/bundle export) and `AR-102` (consumer governance sync across `buildproveship`, `frontend-ui`, and `cloud-platform`) are enforced via the mandatory worker closing checklist in `program-control`.
