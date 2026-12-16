# BuildProveShip lesson register

Canonical register template consolidated into `@pamirascent/code-governance` (`RRDPLAT-532`; originating observations `RRDSCRUM-149`).

These are proposed reference examples, not new permissions or adopted instructions. Each repository's `.github/copilot-instructions.md` and `AGENTS.md` remain authoritative. Read only entries relevant to the current task and verify applicability against current sources. Do not apply `superseded` or `rejected` entries. Use [the lesson record template](lesson-record.md) for worthwhile additions.

## BPS-LESSON-001 v1: Preserve retry distinctions

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Contract drafting/review; applies to the specific operation's sourced retry semantics, not a universal permission to retry writes.
- **Observed:** A draft changed identical-retry behavior into rejecting duplicate requests, collapsing identical retries with changed requests reusing the same key.
- **Sources:** `RRDSCRUM-53` criterion 2 and `RRDSCRUM-149` comment `10840` (read 2026-11-08).
- **Correction:** Before paraphrasing a retry rule, trace operation, identity, key, same-input outcome, and changed-input outcome to the authoritative criterion or implementation. Preserve conditional distinctions; if outcome/admission is uncertain, follow the reconciliation rule instead of assuming safe repetition.
- **Verification:** Review case: same request + same key preserves the logical request. Counterexample: changed request + same key is rejected. Interpretation check only.
- **Review/history:** v1 proposed 2026-11-08 (`RRDSCRUM-149`); consolidated into `code-governance` (`RRDPLAT-532`). No adoption approval recorded.

## BPS-LESSON-002 v1: Read dependency ownership

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Grooming/dependency and interface handoffs. Ticket links alone do not establish a blocker, implementation state, or runtime dependency.
- **Observed:** A report draft misattributed ticket scopes (`RRDSCRUM-99` vs `RRDSCRUM-84`) by inferring from nearby keys instead of reading the tickets.
- **Sources:** `RRDSCRUM-107`, `RRDSCRUM-99`, `RRDSCRUM-84`, and `RRDSCRUM-149` comment `10840` (read 2026-11-08).
- **Correction:** Read each dependency's title, scope, and owning contract; separate required prerequisites from related work and completed foundations. Mark unread or inaccessible links unknown rather than inventing descriptions.
- **Verification:** Review case: `RRDSCRUM-99` maps to feature configuration and `RRDSCRUM-84` to plans/suites. Counterexample: unread linked issues stay marked unknown.
- **Review/history:** v1 proposed 2026-11-08 (`RRDSCRUM-149`); consolidated into `code-governance` (`RRDPLAT-532`). No adoption approval recorded.

## BPS-LESSON-003 v1: Keep test provenance attached

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Reusing audit or test evidence in handoffs. Historical results inform context but never establish current or unrelated acceptance.
- **Observed:** A draft restated historical passing check/build/package results without retaining audit date, commit SHA, or explicit exclusions (such as MCP stdio acceptance).
- **Sources:** `RRDSCRUM-112` comment `10780` (2026-11-05 baseline at `buildproveship/test-management@7b6ebfc54578f551edbae6cf0328fdb7cc1cec6f`) and `RRDSCRUM-149` comment `10840`.
- **Correction:** Carry repository, commit SHA, date, command, environment/input limits, and tested scope with every reused result. Separate `pass`, `fail`, `blocked`, `unrun`, and `historical` evidence, and re-run affected checks after source, dependency, config, or environment changes.
- **Verification:** Review case: historical baseline reported as historical with explicit exclusions. Counterexample: historical unit passes do not claim current MCP or hosted acceptance.
- **Review/history:** v1 proposed 2026-11-08 (`RRDSCRUM-149`); consolidated into `code-governance` (`RRDPLAT-532`). No adoption approval recorded.

## BPS-LESSON-004 v1: Scope tenant, session, issuer, and PII keys canonically without double-hashing or ephemeral IDs

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Auth, session, theme/preference storage, audit logs, client caches, and deletion/withdrawal flows across API and web apps.
- **Observed:** Across PRs `#1173`, `#1174`, and `#1175`, fallback preference scopes used per-reload `crypto.randomUUID()` IDs (losing saved preferences), `scopedVerifier`/`authority` double-hashed already-prefixed `communityKey(issuer, subject)` keys (breaking grants), a web client cached an old bearer token across account switches, activity logs duplicated raw page/comment bodies, and CV withdrawal retained CV-derived detailed copilot checks.
- **Sources:** `buildproveship/buildproveship` PRs `#1173`, `#1174`, `#1175` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Derive theme, session, audit, client, and storage keys deterministically from canonical `tenant + issuer + subject` (skipping re-hashing when a key is already prefixed), re-create bearer clients when tokens change, store redacted metadata rather than raw user bodies in activity logs, and record source provenance so withdrawal/deletion purges all derived data.
- **Verification:** Review case: pre-keyed `communityKey` matches grants without re-hashing; reload preserves `tenant + issuer + subject` theme key; CV withdrawal removes CV-derived checks. Counterexample: ephemeral UUID scopes or double-hashed subjects are rejected.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-005 v1: Pin HTTPS origins before sending bearer tokens and harden CI curl/temp scripts

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** CI shell scripts, `Jenkinsfile*`, GitHub workflows, and exported HTTP/smoke test generators handling credentials or temporary spools.
- **Observed:** In PR `#1172`, `Jenkinsfile.runs-1` passed `Authorization: Bearer` to an unpinned `BPS_UPLOAD_URL` (only `--proto '=https'`, lacking host allowlist and `--disable --globoff`) and deleted temp spools only on success; in PR `#1176`, a generated smoke script interpolated an options object (`[object Object]/cart/...`) instead of a pinned origin string.
- **Sources:** `buildproveship/buildproveship` PRs `#1172` and `#1176` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Validate variable URLs against a pinned `https://<approved-host>` allowlist before sending bearer headers, pass `--disable --globoff --proto '=https' --tlsv1.2` on credentialed CI `curl` (`ci-curl-unpinned-bearer`), install `trap 'rm -rf "$WORK"' EXIT` immediately after `mktemp -d`, and keep generated URL strings distinct from request option objects.
- **Verification:** Guardrail `ci-curl-unpinned-bearer` fails unpinned/unhardened bearer `curl` and passes pinned allowlist + `--disable --globoff`. Counterexample: `--proto '=https'` alone without host pinning still fails.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-006 v1: Bound in-memory Map/Set replay stores and persisted history with capacity and settled eviction

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Long-lived webhook/subscription handlers, replay/idempotency caches, and bounded vault/history arrays.
- **Observed:** In PR `#1172`, a subscription handler kept delivered IDs in an unbounded `Set` without eviction or payload-digest binding; in PR `#1175`, a 500-item `vault.checks` schema cap permanently blocked members after 500 lifetime checks because completed rows were never compacted.
- **Sources:** `buildproveship/buildproveship` PRs `#1172` and `#1175` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Enforce fixed capacity plus settled-only/TTL eviction on in-memory replay/dedup `Map`/`Set` structures (`unbounded-replay-cache`), bind idempotency entries to a digest of the full payload (`BPS-LESSON-001`), and define explicit retention/pruning on persisted history collections.
- **Verification:** Guardrail `unbounded-replay-cache` flags module-level or handler-closure `Map`/`Set` stores with `.set`/`.add` and zero `.delete`/`.clear`/`.size` bounds; bounded LRU/cap passes.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-007 v1: Make staged config and membership writes atomic with pre-recorded rollback

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** CLI/API config switches, membership updates, SQLite authority files, and multi-file staged swaps.
- **Observed:** In PR `#1174`, `switchDevIssuer` moved live files to backup before pushing each path onto `replaced`, so a rename failure left the live file missing on rollback; in PR `#1173`, a persistent store opened SQLite directly instead of the owner-only fenced helper.
- **Sources:** `buildproveship/buildproveship` PRs `#1173` and `#1174` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Stage temp files in the target directory with `fsync`, record backup/rollback entries **before** moving live originals (`non-atomic-config-write`), restore backups in reverse order on any error, and open persistent SQLite stores only through `@buildproveship/test-management/sqlite/v1` (or equivalent fenced `0600` helper).
- **Verification:** Guardrail `non-atomic-config-write` flags direct live-config `writeFile`/`writeFileSync` without staging and backup-before-push rollback loops; pre-recorded temp+rename passes.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-008 v1: Reset React state, forms, and bearer clients across selection, prop, token, or error transitions

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** React/ui-web components, query-driven editors, controlled/uncontrolled forms, and authenticated client hooks.
- **Observed:** Across PRs `#1167`, `#1173`, `#1174`, and `#1175`, editors mounted on `isError` (`!isPending`), `busy` `<Button href>` links stayed clickable, `pageTitle`/uncontrolled `defaultValue`/recovery `confirmForm` leaked previous selection/account values across transitions, nullable `useEditor()` dereferenced before mount, WIP counts read unfiltered backlog totals, and a bearer client ignored `token` changes.
- **Sources:** `buildproveship/buildproveship` PRs `#1167`, `#1173`, `#1174`, `#1175` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Gate dependent views on `isSuccess && data`, key or reset local form/editor state and clients on identity/token/revision changes, keep `busy`/`unavailable` actions non-triggerable across both button and link branches, guard nullable editor instances, and compute visible counts from filtered view data.
- **Verification:** Review case: switching account/selection/token resets state and client; query error renders only error state. Counterexample: reusing stale `confirmForm` or mounting editor on `isError` fails component tests.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-009 v1: Keep UI controls, adapters, outcome mappings, and OpenAPI contracts synchronized

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** Shared UI forms/adapters, OpenAPI specs/descriptions, status/outcome mappers, and newly added local companion servers.
- **Observed:** Across PRs `#1172`, `#1175`, and `#1176`, a community form exposed attachments and fields that the adapter unconditionally rejected or silently dropped, an OpenAPI description claimed review-grant auth while the controller used `read`, an outcome helper diverged on `pending`/`disabled`/unknown statuses, and an executable companion server lacked contract tests for 200/403/404 paths.
- **Sources:** `buildproveship/buildproveship` PRs `#1172`, `#1175`, `#1176` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Wire every visible form control through the adapter or hide/disable unsupported controls, keep OpenAPI descriptions and auth claims regenerated and verified against controllers, share one canonical status projection, and add positive + negative (`403`/`404`) contract tests for every executable server/endpoint.
- **Verification:** Review case: OpenAPI matches controller authority; contract tests verify 200/403/404; form fields round-trip end-to-end. Counterexample: silently dropped inputs or unverified claims fail review.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-010 v1: Enforce `.e2e.test.ts` classification headers and deterministic timers in `.component.test.tsx`

- **Status:** proposed. Human approval and merged revision: pending.
- **Scope:** All `*.e2e.test.*` suites, browser/child-process tests, and `*.component.test.tsx` UI tests.
- **Observed:** Across PRs `#1167`, `#1171`, `#1173`, and `#1176`, Chromium and child-process E2E files declared `Test classification: integration` (or lacked `*.e2e.test.*` naming), while `.component.test.tsx` tests used `10 ms` and `4 s` wall-clock `setTimeout`/`sleep` waits and missed TanStack Query offline pausing semantics.
- **Sources:** `buildproveship/buildproveship` PRs `#1167`, `#1171`, `#1173`, `#1176` Copilot review threads (read 2026-12-14) and `RRDPLAT-608`.
- **Correction:** Mark every `*.e2e.test.*` (and any test launching browsers or real service child processes) with `// Test classification: e2e` (`e2e-test-classification`), and replace `setTimeout`/`sleep` in `*.component.test.tsx` (`component-test-realtime-wait`) with fake timers or observable UI/promise assertions.
- **Verification:** Guardrails `e2e-test-classification` and `component-test-realtime-wait` fail the misclassified headers and real-time waits while passing valid `e2e` headers and virtual-timer/web-assertion tests.
- **Review/history:** v1 proposed 2026-12-14 (`RRDPLAT-608`). No adoption approval recorded.

## BPS-LESSON-011 v1: Strict-CSP Browser Safety & Mount Catch (AR-014)

- **Status:** proposed. Human approval pending.
- **Scope:** Strict-CSP Browser Safety & Mount Catch.
- **Observed:** Blank screen after a rejected mount.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Never import runtime Ajv compilers or `node:*` builtins into browser-reachable code; always chain `.catch(...)` after `.then(mount)` so import/render failures render an explicit fallback instead of a black screen.
- **Verification:** `then-two-arg-mount-handler`. Reject import and render separately under strict CSP and verify the fallback in both cases.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-012 v1: Durable Lease, Reservation & Rollover Recovery (AR-015)

- **Status:** proposed. Human approval pending.
- **Scope:** Durable Lease, Reservation & Rollover Recovery.
- **Observed:** A crashed sender leaves quota reserved.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Give every claimed/queued lease an expiration + sweeper, release/settle DB quota reservations cleanly on throw/timeout, guard transitions with `WHERE state='sending'`, and never discard pending holds/outbox items on period rollover.
- **Verification:** Manual review. Expire a sender across rollover, reclaim once and reject stale settlement.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-013 v1: Honest HTTP Error Mapping (AR-016)

- **Status:** proposed. Human approval pending.
- **Scope:** Honest HTTP Error Mapping.
- **Observed:** Provider outages appear as invalid requests.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Never collapse catch-all internal, SQLite, or provider outage errors into HTTP `400` or `403`; return `500`/`502`/`503` for operational failures.
- **Verification:** `catch-all-client-error-status`. Inject a database outage and a malformed request. Only the malformed request should receive 400.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-014 v1: Canonical Digests & Webhook/Crypto Hygiene (AR-017)

- **Status:** proposed. Human approval pending.
- **Scope:** Canonical Digests & Webhook/Crypto Hygiene.
- **Observed:** Key order changes a scope digest.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Use RFC 8785 `canonicalDigest` (never `JSON.stringify`) for scope/idempotency keys, use maintained SDK signature verifiers (with consistent seconds tolerance), deduplicate webhooks by delivery ID, compare GitHub repo names case-insensitively, and reject fork-PR payloads where required.
- **Verification:** `non-canonical-digest-stringify`. Permute object keys, replay a delivery and reject a tampered signature.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-015 v1: Bound Attestations, Residency & Human Approvals (AR-018)

- **Status:** proposed. Human approval pending.
- **Scope:** Bound Attestations, Residency & Human Approvals.
- **Observed:** A rehearsal treats an unsigned flag as approval.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Verify commit-bound signed provider verdicts (never unverified booleans), enforce configured regional home-cell endpoints (rejecting `global`), block `"prod"` on offline rehearsal paths, and never synthesize human release approvals.
- **Verification:** Manual review. Reject a stale commit, global endpoint and missing human decision independently.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-016 v1: Design/UX Polish & Actionable Recovery (AR-019)

- **Status:** proposed. Human approval pending.
- **Scope:** Design/UX Polish & Actionable Recovery.
- **Observed:** A download loses its blob before navigation.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Render humanized UI copy (never internal enum tokens), pair `"try again"` copy with an actual Retry action, use stable React keys (never full snapshot JSON), defer `URL.revokeObjectURL()` after download start, enforce server-side consent receipts, and test all UI audience branches.
- **Verification:** `sync-revoke-object-url`. Exercise each audience, click Retry and verify download completion before cleanup.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## BPS-LESSON-017 v1: Strict TS Narrowing & Non-Nested Transactions (AR-020)

- **Status:** proposed. Human approval pending.
- **Scope:** Strict TS Narrowing & Non-Nested Transactions.
- **Observed:** An assertion masks a missing union branch.
- **Sources:** RRDPLAT-612, cross-wave review of buildproveship/buildproveship #1184–#1193.
- **Correction:** Use explicit discriminant guards (`if (res.kind !== "...") throw`) to narrow unions instead of `assert.equal`, avoid `typeof` on `import type`, avoid nested SQLite `BEGIN IMMEDIATE`, and avoid fixed-sleep polling loops in tests.
- **Verification:** Manual review. Compile exhaustively and test rollback with one transaction owner and observable completion.
- **Review/history:** v1 proposed 2026-12-15. Awaiting owner review.

## RRDPLAT-210 · Prefer supported integrations

Before writing a client, parser or authentication flow, check the provider SDK, generated client and maintained libraries.
For example, pass a GitHub request to Octokit instead of building the REST URL. Log unsupported custom implementations
as Bugs and add failing and passing fixtures for the underlying mistake. Review `official-sdk` warnings against the
actual provider contract before promotion. Pin necessary exceptions to the exact adapter and document why.
