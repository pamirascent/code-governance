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
