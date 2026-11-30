# Design rules and conventions

Every BuildProveShip design follows these, ours and those Design Studio makes for customers. The design system is v8
(`@buildproveship/tokens`, `@buildproveship/ui-web`). The full standard with the owner's words is
`docs/design/design-standard.md` in frontend-ui; the mechanical checks are the `buildproveship-design-guardrails`
skill there.

## Look and quality

- 2026-11-28: Every design looks professional, like the owner's reference screenshots, not a wireframe. A collection
  page has page tabs with counts, a search box with filter chips, a grid/list toggle, one clear primary action, cards
  with a real thumbnail, a plain title, a category chip, the Jira key and a progress bar that says what it counts, an
  empty state that says what to do, and pagination (RRDSCRUM-762).
- 2026-11-28: Every side-menu item has an icon.
- 2026-11-28: Plain words a non-technical person understands. No internal names, ids or retired terms on screen.
- 2026-11-18: Colours and components come only from v8 tokens and ui-web. No literal colours and no local copies of a
  component.

## Layout and density (owner review of the Design Library, 2026-11-29)

These come from the owner's review of the Design Library on Dev (RRDSCRUM-780 to 785). Each one has a browser or
component test in the app that fails if it returns.

- 2026-11-29: Page tabs are compact one-line tabs (underline for the current one) with a small count pill. They are
  never two-row boxes and are never taller than 40px, so they do not compete with the primary action (RRDSCRUM-780).
- 2026-11-29: A collection page has one toolbar row at desktop widths (1280px and wider): search, filter chips ending
  in + More, the grid/list toggle, then the primary action at the right end. It wraps only on narrow screens
  (RRDSCRUM-781).
- 2026-11-29: Every empty state names the next action and offers it, for example a dashed box with an icon,
  "0 screens uploaded" and "+ Add screen". Never a flat black or blank box that looks broken. It must be visible
  against its card in Dark and Light (RRDSCRUM-782).
- 2026-11-29: Metadata on cards and rows (category, Jira key, counts) is at least 12px and meets WCAG AA contrast
  (4.5:1) in both themes. Use a tinted chip for the category and a chip for the Jira key, and put the progress text on
  the same line as its bar (RRDSCRUM-783).
- 2026-11-29: Side-menu and other labels never break inside a word. They wrap between words, or are cut with an
  ellipsis that shows the full text on hover. Size the column for the longest label (RRDSCRUM-784).
- 2026-11-29: Say each piece of context once. The page header holds the title and one subtitle line, and does not
  repeat the workspace, product or project name that the top bar and breadcrumb already show (RRDSCRUM-785).

## Overview pages (owner review of the Design Studio Overview, 2026-11-29)

These come from the owner's review of the Design Studio Overview (RRDSCRUM-856). Each one is checked by the design lint
on every saved screen and by a browser test in the app.

- 2026-11-29: A button label is one line. Header actions never wrap; give them room or shorten the label, and stack
  the primary and secondary actions at the same width (RRDSCRUM-856).
- 2026-11-29: The eyebrow above a page title never repeats the title or the current product. Use it for context the
  page adds, such as the workspace and Jira site, or leave it out (RRDSCRUM-856).
- 2026-11-29: Summary cards in a row are the same height, with compact key and value rows, and their actions pinned
  to the bottom so every button sits on one line across the row (RRDSCRUM-856).
- 2026-11-29: A completion count ("11 of 24 approved") always has a progress bar beside it, labelled with the same
  numbers (RRDSCRUM-856).
- 2026-11-29: Rows in a "continue" or "next actions" list are never dead ends: the whole row is clickable with a hover
  state and an explicit row action ("Continue →", "Review →"). The "See all" link sits in the section header, not
  below the table (RRDSCRUM-856).

## Component and reference pages (owner review of the Design Studio components preview, 2026-11-29)

These come from the owner's review of the Design Studio components preview (RRDSCRUM-856, issues 7 to 12).

- 2026-11-29: Titles are words a person reads, never code names. Write "Usage Meter", not `UsageMeter`; a heading word
  with a capital inside it is refused. Add a small category chip when the kind of item helps (RRDSCRUM-856).
- 2026-11-29: Show a list once. A glossary puts each coloured status pill directly beside its definition; never a row
  of pills followed by the same words again in a table (RRDSCRUM-856).
- 2026-11-29: Every status has its own icon as well as its colour (spinner Generating, dot Draft and In review, warning
  triangle Changes requested and Requirement changed, check Approved, arrows Superseded, cross Failed). The same
  square for every status is a defect (RRDSCRUM-856).
- 2026-11-29: A step timeline has one continuous connector centred on its markers. Done steps show a check, the current
  step is highlighted, later steps are numbered (RRDSCRUM-856).
- 2026-11-29: Sibling rows never repeat the same label without saying what differs. Each row shows its state (for
  example "Normal · 46%", "Warning (80% or more) · 84%", "Limit reached · 100%") (RRDSCRUM-856).
- 2026-11-29: Screen thumbnails show the real screen, never a few grey placeholder bars, with the title, Jira key and
  status chip in the card header. Colour swatches have room around their contrast chip, and the chip has its own icon
  (check for AA, cross for a failure) (RRDSCRUM-856).
- 2026-11-29: Every callout and banner shows a real icon (info, warning, error, success). A blank or filled square
  where an icon should be is a defect, and so is any icon that falls back to a square because its glyph is missing
  (RRDSCRUM-856).
- 2026-11-29: A step that runs in stages ("Generating, step 3 of 5") shows a small inline step progress beside it
  (RRDSCRUM-856).
- 2026-11-29: When the owner finds the same issue on a second screen, fix it in the shared component (page header,
  status badge, callout, stat, table) so every screen gets the fix, not screen by screen (RRDSCRUM-856).
- 2026-11-29: Never stack two full-width callouts. Keep one prominent callout; a second message is a quiet one-line
  note with its own icon (lock for read only, info for draft) (RRDSCRUM-856).
- 2026-11-29: A list the person chooses from has a checkbox on every row, the key and title on one line and the status
  pill beside it, so items can be left out before the next step (RRDSCRUM-856).
- 2026-11-29: A form ends in one action footer bar: the helper line on the left, then Cancel and the primary action on
  the right. An action that spends a generation says its cost there ("It uses 1 generation") (RRDSCRUM-856).
- 2026-11-29: A page that is one step of a wizard shows a stepper in its header (done steps with a check, the current
  step highlighted, later steps plain) and has no numbered subheading that repeats its title (RRDSCRUM-856).
- 2026-11-29: A list of states or tags is a row of subtle pills, never a grey comma list ("States: a, b, c")
  (RRDSCRUM-856).
- 2026-11-29: A checkbox list of three or more rows has "Select all (N)" in its header, next to the selected count
  (RRDSCRUM-856).
- 2026-11-29: Actions that act on a whole list (Add, See all) sit at the right of the list's header, never below the
  last row (RRDSCRUM-856).
- 2026-11-29: An uploaded image (a logo) shows a thumbnail and a Replace action on its row, or Upload when empty; a
  file name alone is not enough (RRDSCRUM-857).
- 2026-11-29: An input that starts an import or fetch has its action button beside it and says what it brings in
  (for example Import: colours and fonts) (RRDSCRUM-857).
- 2026-11-29: A brand or theme preview uses every token the person set (logo, primary and accent colours, heading and
  body fonts) in Light and Dark, so they can judge them together (RRDSCRUM-857).
- 2026-11-29: A token table shows each token, not only its value: a colour swatch with its contrast chip (for example
  AA 8.6:1), and a visual sample for radius, spacing and type. A claim such as "every pair passes AA" is backed by the
  numbers on the page (RRDSCRUM-857).
- 2026-11-29: A table of mixed kinds (colour, spacing and radius, typography) has a search box and category filter
  chips (RRDSCRUM-857).
- 2026-11-29: Wherever a person can approve, they can also request changes, side by side (RRDSCRUM-857).
- 2026-11-29: An action is a button, never a link buried in a sentence; secondary actions sit in the footer bar
  (RRDSCRUM-857).
- 2026-11-29: A review queue lists compact rows (about 48px: small thumbnail, name, Jira key, status pill), never tall
  empty wireframe boxes, so the whole queue is visible at once (RRDSCRUM-857).
- 2026-11-29: A version shown in a review header is a switcher (v2 with a menu to open or compare v1), not static text
  (RRDSCRUM-857).
- 2026-11-29: Every preview toolbar offers Light and Dark next to the device sizes (RRDSCRUM-857).
- 2026-11-29: In a review pane the acceptance criteria come first and the decision follows them (RRDSCRUM-857).

## Review and detail pages (owner review, 2026-11-29)

From the owner's review of Journey detail and Screen review on Dev (RRDSCRUM-787 to 802). Each has a test in the app.

- 2026-11-29: A page about visual work shows visuals. Steps or items that have a screen show its thumbnail; those
  without show a dashed empty box with the action to add one. Never only text rows or a bare "Open" link
  (RRDSCRUM-787, 788).
- 2026-11-29: A list of statuses is shown as one pill per status (for example "Default: Designed", "Empty: Missing"),
  never as a run-on sentence (RRDSCRUM-789).
- 2026-11-29: A sequence is numbered (1., 2., ...), shows its order with a connector, and is an ordered list for
  screen readers (RRDSCRUM-791).
- 2026-11-29: A detail page is reached and left through a breadcrumb ending in its own name, never a floating back
  button (RRDSCRUM-792).
- 2026-11-29: Headers are compact: no stacked empty blocks; the content starts within the first screen (RRDSCRUM-790).
- 2026-11-29: Switchers (states, views, modes) are one compact row of pills, never stacks of full-width buttons
  (RRDSCRUM-793).
- 2026-11-29: Never repeat a group's label inside its rows (RRDSCRUM-794).
- 2026-11-29: A review decision (Approve, Request changes) is always visible without scrolling; on a queue the list and
  the review pane scroll independently, and approving moves to the next item ("Approve & Next", key A, arrows to step)
  (RRDSCRUM-795, 800, 801).
- 2026-11-29: A queue offers search, status filters with counts (defaulting to what needs action), grouping, Prev and
  Next, and collapses groups that are done (RRDSCRUM-796, 798, 799).
- 2026-11-29: Every action sits next to what it acts on; a bulk action names its scope, and batch approval still records
  one approval per screen, pinned to its exact version, by the person who confirmed (RRDSCRUM-797, 802).

## Galleries and filters (owner review of All screens, 2026-11-29)

From the owner's review of the Design Library All screens tab on Dev (RRDSCRUM-809 to 813). Each has a test in the app.

- 2026-11-29: Offer a filter once. A choice is never shown both as cards and as pills on the same page; segments are
  one compact row of pills with counts, empty ones last and muted (RRDSCRUM-809).
- 2026-11-29: A filter with more than 6 options is a dropdown with counts, not a grid of buttons. Search, filters, sort
  and the view toggle share one toolbar row, and the first item is visible above the fold at 1280x800 (RRDSCRUM-810).
- 2026-11-29: Any list of designs shows a thumbnail per item (or a dashed "no preview" box), with title, area chip,
  status pill and one action, and numbered pages (RRDSCRUM-811).
- 2026-11-29: Metadata of different kinds never shares one text run: the title is strongest, the area is a chip, the
  status is a pill; in list view they sit in aligned columns (RRDSCRUM-812).
- 2026-11-29: A fixed defect stays fixed on every page. Its guard checks every page and tab that shows the element, in
  Dark and Light and at 1280 and 1440 wide, not only the page where it was first seen; a defect that comes back gets
  its root cause written in Jira and a wider guard (RRDSCRUM-813 after RRDSCRUM-784).
- 2026-11-29: A design preview is laid out at its designed width and scaled to fit, centred; it never reflows to its
  container's width. Fullscreen fills the screen, limited by height on ultra-wide displays, and text stays readable
  (RRDSCRUM-820).
- 2026-11-29: Text and controls use scalable units (rem, em) and grow with browser zoom up to 200%; nothing outside a
  design canvas may cancel browser zoom with px-only sizes, viewport units or a scale transform (RRDSCRUM-821).
- 2026-11-29: Work pages (queues, galleries, tables, review) use the available width; only long-form reading text caps
  its line length (RRDSCRUM-825).
- 2026-11-29: Leaving a page to look at something and coming back restores the page as it was: tab, selection,
  filters, scroll and zoom (RRDSCRUM-827).
- 2026-11-29: Preview in Dev opens the real built screen; when a screen is not built yet the action is disabled with a
  tooltip saying so, never a stand-in page (RRDSCRUM-826).

## States, forms and dialogs (automated review of the Onboarding screens, 2026-11-29)

From the automated Gemini review of the 16 Onboarding screens (RRDSCRUM-869), the kinds of issue no rule covered yet.
Design Studio's agent gate (`design-lint/state-rules.ts`) refuses a generated screen that breaks the markup-checkable
ones; `npm run design:review` checks contrast and code boxes on the drawn screen in Dark and Light.

- 2026-11-29: Every button label, primary, secondary and sign-in buttons included, meets WCAG AA (4.5:1) against its
  own fill in Dark and in Light. A button never keeps its Dark fill in Light, and white text on a light accent fill
  is a failure (RRDSCRUM-869).
- 2026-11-29: When content fails to load, the state hides what it could not load and offers Try again; it never shows
  the list or choices under a "could not load" message (RRDSCRUM-869).
- 2026-11-29: Every state of a screen keeps the screen's frame: its heading, its mode switcher (so the person can
  switch or leave), and the same labels and placeholders on its fields. Only the message and the part it is about
  change (RRDSCRUM-869).
- 2026-11-29: A note that explains one action sits right under that action, never at the bottom of the form
  (RRDSCRUM-869).
- 2026-11-29: A one-time code is one field (`autocomplete="one-time-code"`, numeric keyboard), never a row or stack of
  one-digit boxes (RRDSCRUM-869).
- 2026-11-29: An inline error says what actually went wrong. It never states a format rule the value already meets,
  such as "Codes are 6 digits." under a six-digit code that did not match (RRDSCRUM-869).
- 2026-11-29: A busy button shows a spinner inside it and says what is happening once; no text under it repeats its
  label (RRDSCRUM-869).
- 2026-11-29: A confirmation ("Unlink LinkedIn?") and a request to sign in again ("Confirm it is you") are modal
  dialogs centred over the page with a backdrop; they never replace the page or sit below it (RRDSCRUM-869).
- 2026-11-30: Never show notes about the design on the screen: no Jira keys, "Placeholder:" labels, approval dates or
  remarks about the copy. They live in Jira and the design notes (RRDSCRUM-869).
- 2026-11-30: Diagrams and cards use solid token fills and labels, never hatched or dotted wireframe fills; a loading
  state shows a spinner and what is happening, never grey bars alone (RRDSCRUM-869).
- 2026-11-30: Any cards side by side in a row are the same height, not only summary cards; a list of items with
  actions is drawn as rows, never as bullets (RRDSCRUM-869).
- 2026-11-30: A heading under a switcher names the chosen option ("Sign in"), never all of them ("Sign in or create an
  account"); the same sentence never appears twice on one screen, in a card and a side panel alike (RRDSCRUM-869).
- 2026-11-30: On a form with one field (a code, a name, an email), the primary action stays disabled until the field
  has a value; the page says what to enter. Owner decision on Verify email, 30 Nov 2026 (RRDSCRUM-869).
- 2026-11-30: Customers' designs are right the first time. Every lesson from our own reviews becomes a rule here and a
  check, and Design Studio runs all of them (gate, drawn checks in Dark and Light, AI review) on every screen it
  generates and fixes what they find before the customer sees it (RRDSCRUM-808).
- 2026-11-30: Every screen goes through `npm run design:review` before review: drawn-screen checks, the AI review, and
  an Expected version next to the Actual one in Dark and Light (RRDSCRUM-869).

## Themes

- 2026-11-28: Every design ships in both Dark and Light; both are drawn and checked before review. A draft in one theme
  is not ready.
- 2026-11-28: The default theme is System (follows the device). This replaces "dark is the default" (RRDSCRUM-631).
- 2026-11-29: The running app matches the approved Design System palette exactly; any difference between Dev and its
  designs is a Bug. Colours exist only in `@buildproveship/tokens` as semantic properties (RRDSCRUM-823).
- 2026-11-29: Users and customers can switch theme (palette, accent, Dark/Light/System) quickly with no reload; a
  customer's brand colours can become a theme once they pass AA contrast. Themes are token sets only, never colours in
  components (RRDSCRUM-824; the switcher UI waits for an approved design).

## Real data

- 2026-11-28: Every list and table design holds up with 0 items, 1,000+ items and long text. Draw the Empty, Many and
  Long text states; a list or table cannot be approved without them (RRDSCRUM-739).
- 2026-11-28: Design Studio offers a Normal and a Stress preview (Empty, 1,000 rows, Long text) for every such screen.
- 2026-11-28: Long lists have search, filters, sort, paging and a total. Titles truncate cleanly; raw UUIDs are never
  shown.

## Navigation and products

- 2026-11-28: Inside a product, the side menu shows only that product. Other products are reached only through the
  Products switcher.
- 2026-11-28: Each product has its own Overview.
- 2026-11-28: Products that are not open yet ("Coming soon") are left out of the side menu (RRDSCRUM-754). This
  replaces the older "always-visible Coming soon rows".
- 2026-11-28: Every count and item that can be clicked opens the data behind it.

## Screens and components

- 2026-11-28: One component per approved screen. Do not keep placeholders for only some modes; every mode the screen
  supports is drawn and built.
- 2026-11-25: Design pages show only the current rule. Decision history lives in Jira and `approvals.md`.

## How a design moves

- 2026-11-26: Design Studio, the Design Library in the BuildProveShip app, is the source of truth for design. The old
  hub is retired.
- 2026-11-28: Every new or fixed design is saved in Dev Design Studio as a new version, In review, and the owner is told
  where it is. Implement only after approval recorded against that exact version.
- 2026-11-28: For each reference design the owner sends: a Jira design ticket with the screenshot and his words, a
  Design Studio version in Dark and Light, then the build after the work he has put first.
- 2026-11-28: The owner's written approval "as is" lets a draft be built: align it with these conventions, record the
  approval in Jira and `approvals.md`, build it. Issues found later become Bugs.
- 2026-11-29: Design Studio must not make poor designs in the first place. An agent (or a future AI generator) builds a
  new screen only from a page pattern taken from the owner's reference screenshots (collection, table, review-queue,
  detail, overview, form), with colours only from tokens, and checks it itself in Dark, Light and with stress data
  against the reference before it goes In review. `studio:put` refuses a screen that breaks any rule or has no
  self-review screenshots; customers' own saves get warnings only (RRDSCRUM-803, RRDSCRUM-804).
- 2026-11-29: A primary action is never enabled when it would act on nothing: say the count, or disable it with the
  reason. Every choice shows what it affects (a count) before it is chosen (RRDSCRUM-834).
- 2026-11-29: A confirm never offers an option that does nothing. Each choice shows how many items it covers; a choice
  covering none is disabled; the confirm button names the real count and is never active at 0; when nothing
  qualifies, the button that opens the confirm is disabled with a tooltip saying why. A required reason is a textarea
  with a placeholder and a required marker; choices sit inline with no visible box, keeping their fieldset and legend
  for assistive technology (RRDSCRUM-834).
