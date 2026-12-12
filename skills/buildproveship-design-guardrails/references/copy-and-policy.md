# Copy, decisions and policy

## Copy guide

Follow `docs/design/copy-guide.md` in `frontend-ui`: preferred terms (`Read-only`, `Unavailable`, `can't`), standard error/stale/denied/empty patterns (`We couldn't load <thing>` + `Try again`), role names (`Dev/Test` for tester label), the draft banner, and button labels. Never keep a parallel copy elsewhere.

Never name real customers or external customer vendors; use synthetic data only.

## Product rules that are not up for redesign

- QA Community never shows a score, rank, or percentage to members; counts (`2 of 3 free checks left this month`) are acceptable.
- AI may draft; a human owner always approves.
- Credits (`RRDSCRUM-281`): 3 free quick checks a month, then 1 credit each; detailed review 3 credits; job-ad tailoring 2 credits.
- Narrow = Library phone width, `24rem` (`390px` viewport).
- `RRDSCRUM-257` owns quality-gate rules; `RRDSCRUM-256` owns the latest-attempt tie-breaker.

## Decisions

- Prices, credits, limits, retention, permissions, role names, thresholds, and notification rules are **policy**. Never invent a value; mark it `<span class="bps-tag">Policy pending</span> (Dn)` and add a row to the draft's `DecisionsPanel` (`ID`, `question`, `proposed`, `owner ticket`, `status`).
- Each decision has **one owner ticket**. Other tickets show a single row `Decided in <KEY>` with a link — never duplicate the question.
- Before adding a number another ticket might share, search existing drafts and Jira.
- Once the owner decides, update the row status to `Decided by owner, <date>`, update affected drafts, and comment on the owner ticket.
