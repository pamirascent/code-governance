---
name: buildproveship-design-guardrails
description: Guardrails for BuildProveShip design and design-code changes — Design Studio drafts and merges, Design System tokens (`--bps-v8-*`), `@buildproveship/ui-web/v8` components in `frontend-ui`, and render/accessibility gates. Use before creating or editing a design draft, token, component, design page, or design PR.
---

# BuildProveShip design guardrails

Encodes the 27 defects from the 18 Nov 2026 design review (`RRDSCRUM-295` to `321`) and subsequent `BPSDS-*` / `RRDSCRUM-934` (`bps-` token/class migration) rules. Almost all stemmed from copying tokens, CSS, components, decisions, or copy text instead of consuming or generating from the single source of truth.

## Design source of truth

Design Studio inside BuildProveShip is always the source of truth for designs (owner ruling, 26 Nov 2026). The older Design Library hub and area artifacts are retired (history only).

- Start from Design Studio (`Journeys`, `Components`, `All screens`, `Screen review`, and each screen's versions) and `docs/design/library-index.json` in `frontend-ui`.
- If code, a repo record, or Confluence disagrees with Design Studio, Design Studio wins. If Design Studio disagrees with a newer owner decision in `buildproveship-rules`, update Design Studio.
- Retired Library IDs fail `pnpm run check:guardrails`.

## The 12 design rules

1. **One source for every fact; never paste a copy.** Tokens live only in `packages/tokens` (`--bps-v8-*`); CSS comes from built `v8.css`. Never redeclare core tokens (`--ink`, `--teal`, `--focus`) or inline Library `<style>` blocks; generate paired outputs from one source with a drift test.
2. **Generated files stay generated.** Never hand-edit `bundle.css`, `tokens.json`, `ported.json`, or the Library output — edit the source/generator and run `pnpm run build:design-system` or `pnpm run build:library`.
3. **Reuse before creating.** Check `packages/ui-web/src/v8/index.ts`, the Design System component catalogue, and [components and reuse](references/components-and-reuse.md) before adding markup or CSS.
4. **One vocabulary.** Status words, tones, icons, and shapes come from the status registry in `packages/tokens`; follow [copy, decisions and policy](references/copy-and-policy.md).
5. **Never invent policy; each decision lives in one ticket.** Mark open policy rules `Policy pending` in `DecisionsPanel` and link to the owning ticket.
6. **Accessibility is built in, not bolted on.** Follow [the accessibility contract](references/accessibility.md) (`aria-modal`, `aria-disabled` with visible reason, `aria-busy` + `role="status"`, table `<caption>` + `scope`, `aria-current`, Keyboard & Screen reader notes).
7. **Every screen covers the full state set:** `default`, `loading`, `empty`, `error`, `denied`, `stale`, and `narrow` (`24rem`), plus ticket-specific states.
8. **Merge through the loader, never `document.write`.** Register Library areas via JSON manifests read by `design/library/loader.js` with unique area-prefixed IDs.
9. **Delete replaced code; don't keep shims.** Nothing is in production; delete superseded components, CSS, exports, and duplicate tests in the same PR.
10. **Docs match today's code.** Regenerate the Design System and update READMEs/changelogs in the same PR.
11. **Draft is not approved; merge is not approval.** Approval status lives in `docs/design/approvals.json` and Design Studio. Never build unapproved designs into shared app components; never press Approve for the owner.
12. **Prove it before saying done.** Run the automated render, axe, narrow (`390px` / `24rem`), and guardrail checks in [testing and CI](references/testing-and-ci.md) and report exact counts.

## List, table and repeated-card screens

Show Empty, Many (1,000+ items) and Long text states, a total count, search or filtering and pagination or virtualization. Test 2,000 rows with 300-character titles at 390px. Wrap or truncate to two lines without overlap or horizontal scrolling. Include proposal JSON and UI copy in `designSystem.paths`. For each screen record `kind`, `states`, `totalCount`, `search` or `filter`, `pagination` or `virtualization`, and measured `stress` fields (`rows`, `titleLength`, `width`, `horizontalOverflow`, `maxLines`). Describe evidence and leave release approval to a person.

## Before you open a design PR or save a draft

- [ ] No copied tokens or literal hex colours; generated files rebuilt, not hand-edited.
- [ ] Reused `@buildproveship/ui-web/v8` components; no duplicate per-ticket helper CSS.
- [ ] Full state set verified at `1280px` and `390px` (`24rem`) in Light and Dark themes with zero horizontal overflow.
- [ ] Accessibility contract and `200%` text zoom verified via Playwright + axe.
- [ ] Approval status accurate; unapproved drafts never shipped into app code.

## References

- [Single source and generation](references/ssot-and-generation.md)
- [Components and reuse](references/components-and-reuse.md)
- [Accessibility contract](references/accessibility.md)
- [Copy, decisions and policy](references/copy-and-policy.md)
- [Drafts and the Design Library](references/drafts-and-library.md)
- [Testing and CI](references/testing-and-ci.md)
- [Approvals and process](references/approvals-and-process.md)
