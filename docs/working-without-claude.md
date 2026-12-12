# Working without Claude (RRDPLAT-504)

Any agent (GitHub Copilot, Codex/ChatGPT, local models) can carry on the work. Nothing below needs Claude, a Claude
session, a Claude "thread", a decision "card" or a Claude Remote Control session on the Mac.

- **Rules:** read `AGENTS.md` in the repo. The design, product and code-quality rules are plain Markdown in
  `skills/buildproveship-rules/SKILL.md` and `skills/buildproveship-code-quality/SKILL.md` (source:
  pamirascent/code-governance `skills/`). `.claude/` only holds Claude Code wiring (a hook that blocks hook bypasses);
  every other agent follows the same rule by hand: no `--no-verify`, `-n`, `HUSKY=0` or `core.hooksPath` override.
- **What to work on:** Jira filter 10094 "Start here"
  (https://noisegatemusicstudios.atlassian.net/issues/?filter=10094), in rank order; read each ticket's Agent brief
  first. Current state: the Confluence handover page 31916034, section 19
  (https://noisegatemusicstudios.atlassian.net/wiki/spaces/RRDOCS/pages/31916034). Comment on the ticket as you start,
  progress and finish.
- **Fresh Jira chat entry (RRDPLAT-499, RRDPLAT-509):** starting a ticket from a Jira key (`Complete <KEY>`) enters through the
  Orchestrator launcher (`control/orchestrate.py workspace prepare --ticket <KEY> --repo <repo>`), which claims an
  exclusive clean A010 worktree slot, fetches `main`, creates a separate ticket branch, reuses clean slot dependencies
  or APFS copy-on-write `node_modules` snapshots when the lockfile fingerprint matches (or runs
  `pnpm install --offline --frozen-lockfile --ignore-scripts --store-dir /Volumes/A010/caches/pnpm-store` with online
  fallback after package preflight, never `shamefully-hoist` and never `npm ci`), and verifies hooks strictly
  (`pnpm run prepare` because `.npmrc` sets `ignore-scripts=true`, then `pnpm run check:hooks` per RRDPLAT-485).
  Currently wired and enforced for supervised Antigravity on the Mac (BuildProveShip pilot): an unprepared chat must stop
  before editing; other clients are not claimed enforced until their entry routes are connected.
- **Check:** in a clean clone on a pnpm repo, `pnpm install --frozen-lockfile --ignore-scripts` (needs a GitHub Packages
  token for `@buildproveship` and `@pamirascent`; on Rahul's Mac pass `--store-dir /Volumes/A010/caches/pnpm-store`),
  then `pnpm run prepare`. Local `pre-commit` (< 3 s) runs cached Prettier + `gitleaks git --staged`, and `pre-push`
  blocks pushes to `main` and protects immutable release tags (< 2 s on verified `hosted-merge-gate` repos; repos
  without a verified hosted gate still run lock-free local `check` until Cloud PR CI + branch protection are enabled).
  Run targeted checks locally on hosted-gate repos and let Cloud CI (`ci / ci`) run the full suite.
- **Merge your own PR:** one branch per ticket (`feature/<KEY>-<n>-<name>`), draft PR with the `do-not-merge` label.
  After `buildproveship-hooks merge-proof` passes on the head commit (green Cloud CI `ci / ci` on `hosted-merge-gate`
  repos without requiring `~/.cache/bps-prepush-passed`, or local `pnpm run check` elsewhere):
  `gh pr ready <n> && gh pr edit <n> --remove-label do-not-merge && gh pr merge <n> --squash --match-head-commit <sha>`.
  Never `--admin`, never force-push, never push to `main`, never commit a secret. If you cannot run the check, hand
  Rahul one command joined with `&&` (never `;`) that runs the check and then merges with `--match-head-commit`.
- **Dev keeper (Mac only, read-only):** two Devs run under launchd: 33336 follows `main`, 33337 the newest release tag.
  Check with
  `BPS_DEV_KEEPER_HOME=/Volumes/A010/bps-dev-keeper/dev-main bash ops/dev/dev-keeper.sh status` (add
  `BPS_DEV_KEEPER_TRACK=release BPS_DEV_KEEPER_HOME=/Volumes/A010/bps-dev-keeper/dev-release` for 33337), run from an
  up-to-date `main` checkout. Without a shell on the Mac, read
  `/Volumes/A010/bps-dev-keeper/dev-main/<current slot>/.build/dev-source.json` (`current` names the slot) and the
  last "Dev runs" line of `dev-main/data/dev.log`. Never stop, restart or rebuild a keeper Dev; merged `main` reaches
  Dev by itself. Run your own preview on port 33338 or higher.
- **Approvals:** only Rahul approves designs, tests, Terraform applies and Prod deploys. Ask him in plain language, one
  question at a time with your recommended option, on the Jira ticket (and in your own chat with him). Give him exact
  copy-paste commands for anything he must run (`bash <script>` / `zsh <script>` as its shebang says).
- **Record decisions** the same day: a Jira comment plus the matching file in pamirascent/code-governance
  `skills/buildproveship-rules/`.
