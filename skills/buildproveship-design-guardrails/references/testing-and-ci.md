# Testing and CI

## Before saying done

| Change                           | Run                                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Any code                         | `pnpm run build`, `pnpm test`                                                                                              |
| Design pages or components       | `pnpm run test:design`, `pnpm run build:design`, `pnpm run test:design:browsers`                                           |
| Cross-browser risk (layout, CSS) | `pnpm run test:design:cross-engine`                                                                                        |
| Tokens or component CSS          | `pnpm run build:design-system` and its drift test                                                                          |
| Library areas                    | `pnpm run build:library` and its tests                                                                                     |
| Drafts                           | parse + unique IDs; every screen × state at `1280px` and `390px`: zero page errors, `scrollWidth <= innerWidth`, no `&lt;` |
| Everything                       | `pnpm run check:guardrails` (and `node scripts/check-guardrails.mjs <changed paths>` in `frontend-ui`)                     |

Report exact commands run, observed counts, and anything not run. "Unit tests pass" alone is never "done".

## Rules for tests

- Every PR runs build, unit, design, browser + axe, and screenshot baselines at `320px` and `1280px` (`317`).
- No duplicate tests testing shims — delete the shim and duplicate test (`318`).
- No hand-maintained lists of tests, pages, or stories; derive from globs or a single manifest with a drift check (`318`, `319`, `321`).
- Every test file carries the classification header required by `AGENTS.md`.
- Never loosen assertions to hide regressions (for example, missing error announcements).
- Crashed workers or skipped tests are failures — rerun cleanly until every test executes.
