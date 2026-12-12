# Lesson record

Copy this shape only when a durable correction is warranted. Keep entries short; detailed sanitized commands and review evidence belong in the owning Jira issue. Do not fill missing evidence with assumptions.

- **ID and version:** Stable project-scoped ID (`BPS-LESSON-NNN v1`); increase the version on correction.
- **Status:** `proposed`, `adopted`, `superseded`, or `rejected`.
- **Scope:** Repository, task type, affected behavior, and when this does not apply.
- **Observed:** What actually failed or needed correction, separated from inference.
- **Sources:** Exact file/commit/test, ticket/comment version, or dated observation. Prefer immutable commit links; mutable ticket/PR links require the observation date and quoted engineering fact.
- **Correction:** The smallest repeatable action and its canonical destination.
- **Verification:** Realistic case, counterexample, commands or review actually performed, inspected revision, result, and any unrun check or remaining limit.
- **Review:** Independent reviewer evidence and human approval link. Write `pending` where absent; record the merged revision only after verifying it.
- **History:** Date, reason, prior version/revision, and replacement ID if applicable.

A proposed record is not an adopted instruction. An adopted record remains conditional on its scope and current source evidence. If a permission or safety boundary is involved, the record cannot grant or relax it.
