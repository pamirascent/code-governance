# Accessibility contract

Every draft, page, and component must satisfy all of these checks before review or merge:

| Rule                                                                                                                                      | Why (defect)                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Preview dialog mock-ups use `aria-modal="false"`. Real dialogs use `aria-modal="true"`, trap focus, and return focus on close.            | `true` on static previews hid the whole Library from screen readers (`295`)       |
| Disabled controls use `aria-disabled="true"` + visible reason linked with `aria-describedby` and stay focusable; never native `disabled`. | Native `disabled` controls cannot be reached or explained via keyboard/SR (`298`) |
| Loading regions set `aria-busy="true"` alongside a separate `role="status"` element announcing what is loading.                           | Missing loading announcements (`298`)                                             |
| Every data table has a `<caption>` (visually hidden is acceptable) and `scope` on header cells.                                           | Missing captions and header scopes (`298`)                                        |
| Current item in any navigation uses `aria-current` (`page` or `step`).                                                                    | Missing navigation state (`298`)                                                  |
| Every screen's notes include both a `Keyboard:` line and a `Screen reader:` line.                                                         | Missing assistive documentation (`298`)                                           |
| Element IDs are unique per page, plain ASCII, and use the area prefix.                                                                    | Duplicate or curly-quoted IDs (`259`)                                             |
| Colour is never the only signal: every status pairs a word and an icon; each shape has one meaning.                                       | Ambiguous status shapes (`309`)                                                   |
| Text contrast ≥ `4.5:1` (`3:1` for `24px+`, meaningful borders, and focus rings) in Light and Dark themes.                                | Low-contrast text and border contrast failures (`312`)                            |
| Touch targets ≥ `44px` at phone width (`24rem` / `390px`).                                                                                | Unusable mobile tap targets                                                       |
| Tabs: `2–6` peers with arrow-key navigation; `7+` peers use `ScreenPicker`.                                                               | Contradictory tab limits (`312`)                                                  |

Test with Playwright + axe, keyboard-only navigation, and `200%` text zoom at `390px`.
