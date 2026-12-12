# Components and reuse

## Look first

1. `packages/ui-web/src/v8/index.ts` in `frontend-ui` — what code exports.
2. The Design System artifact's component list and READMEs (`ported.json` from `pnpm run build:design-system`).
3. `design/library/areas/*` — approved page patterns already drawn.

If something close exists, use it or extend it with a variant. Only if nothing fits, propose a new component.

## Jobs that already have a component

| Job                         | Use                                                                        | Not                                         |
| --------------------------- | -------------------------------------------------------------------------- | ------------------------------------------- |
| Label/value tiles           | `StatGrid`                                                                 | `.xx-stats`, `.xx-counts`, `.xx-figs`       |
| Note or explanation box     | `Callout` (icon + word, not a coloured left border alone)                  | `.xx-rule`, `.xx-sugg`                      |
| Several fields in a row     | `FieldRow`                                                                 | `.xx-fields`, `.xx-thresh`                  |
| Value of a maximum          | `Meter` (`role="meter"`, text label always shown)                          | `.xx-meter`                                 |
| Simple chart                | `BarChart` (with hidden table fallback)                                    | `.xx-bars`, `.xx-chart`, `.xx-spark`        |
| Ordered events              | `Timeline`                                                                 | `.xx-timeline`, `.xx-attempts`              |
| Dialog mock-up in a preview | `DialogStage` (`aria-modal="false"`)                                       | `.xx-stage`, `.xx-overlay`                  |
| Pick one of several cards   | `ChoiceCards` (radio group, arrow keys)                                    | `.xx-plans`, `.xx-tpl`, `.xx-areas`         |
| Two columns that stack      | `TwoColumn`                                                                | `.xx-pair`, `.xx-split`                     |
| Open decisions              | `DecisionsPanel`                                                           | ad-hoc lists                                |
| Phone-width preview         | the Library phone frame, `data-device="phone"` (`24rem`)                   | `.xx-narrow`, `.xx-phone` at 390/460px      |
| Status                      | `StatusBadge` from the registry                                            | `.xx-badge[data-status]` with its own icons |
| Old vs new                  | `DiffList` (line or row mode)                                              | separate `DiffLines`/`DiffRow`              |
| Version of a run            | `VersionBundle` / `VersionLine` (same four parts: case, recipe, data, env) | a line that drops a part                    |
| Nothing to show             | `EmptyState`                                                               | custom empty markup                         |
| Loading/error/denied/stale  | `Skeleton` + `StateMessage`                                                | custom banners                              |

## Making a new component

- Tokens only (`--bps-v8-*`); no hex; spacing from the scale.
- Prefix: `bps-ui-v8-` in code (`bps-` in the Design System, per `RRDSCRUM-934`). Data attributes: `data-status` for state, `data-kind` for variant.
- Tests: render, roles, keyboard navigation, axe.
- An example page in `frontend-ui` (`design/site-workspace`).
- A Design System README: summary sentence, Use when, Don't use when, States, Accessibility, Code status.
- One component per job; merge overlapping proposals instead of adding duplicates.

## Retiring

Nothing is in production. When a replacement exists, delete the old component, its export, its CSS, its tests, and any compatibility branch in the same PR, and update every caller.
