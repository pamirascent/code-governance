# Drafts and the Design Library

## A draft

- Structure: group chip, screen tabs, and per screen `<section class="screen" role="tabpanel" id="scr-X" data-screen="X" hidden>` with `.screen-meta` (eyebrow, title, draft badge, ticket link, notes including `Keyboard:` and `Screen reader:`), `.statepick` row, and `.frame` with one `.st[data-st]` per state starting with the draft banner.
- **Link** `design/library/library.css`; never inline the Library CSS. Ticket CSS uses one short prefix shared across classes and IDs.
- Use shared components ([components](components-and-reuse.md)). Per-ticket helper CSS is permitted only for genuinely new patterns proposed as Design System additions.
- Required states per screen: `default`, `loading`, `empty`, `error`, `denied`, `stale`, `narrow` (`24rem`), plus ticket-specific states.
- Keep `DecisionsPanel` on a merged screen, not only in an intro stripped on merge.
- If a generator builds the draft, edit the generator and rebuild; never edit its output.

## Merging into the Library

- Add `design/library/areas/<ticket>.json` (`id`, `ticket`, `group`, `label`, `css`, `tabs`, `sections`) and the sections file so `pnpm run build:library` includes it via `design/library/loader.js`.
- **Never** use `document.write`, per-ticket merge scripts, `currentScript.previousElementSibling`, or broad `[role=tablist]` fallbacks.
- Deep links use `#screen/state` and `data-go` / `data-go-st` handled by the loader's single router.
- IDs must be unique across all areas (verified by the build test).

## Publishing

- Verify first ([testing](testing-and-ci.md)): valid HTML, unique IDs, every screen × state at `1280px` and `390px` with zero page errors, `scrollWidth <= innerWidth`, and no escaped `&lt;` entities.
- Republish to the same versioned target; never create duplicate artifacts for the same ticket.
- Move the Jira ticket to `In Progress`, never `Done`, until the owner approves the design.
