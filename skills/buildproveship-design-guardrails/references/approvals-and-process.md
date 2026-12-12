# Approvals and process

- **Draft vs approved** lives only in `docs/design/approvals.json` (`screen`, `revision`, `status`, `approver`, `date`, `link`) and Design Studio. READMEs link to it instead of restating approval status.
- **A merge is not an approval**, and neither is a commit, canvas, or screenshot.
- Record an owner approval only from the owner's own words (with date and link), never relayed secondhand by another agent.
- Never ship an unapproved design into shared components used by an application or into a deployed site.
- Design tickets stay `In Progress` after a draft is published — never `Done` — until the owner approves.
- Every Jira design comment reports: link, screens and states covered, open decisions, and proposed Design System additions.
- **Delete replaced paths.** Remove superseded code, tests, folders, and docs in the same PR.
- Keep working trees focused on live sources; frozen archives, screenshots, and binaries belong in tags or artifacts, not committed under `design/`.
- Name files and stories by feature, never by ticket number (e.g. `SavedViews`, not ticket codes).
- Keep READMEs, the Design System, and changelogs aligned with code in the same PR; use changesets and bump versions.
