# Draft evolution proposals

Use a JSON array on standard input. Send stable, non-sensitive defect names (two to eight alphabetic words of 2–16 characters separated by spaces, underscores or hyphens). Use a unique source ID per thread, PR or design finding. Do not send comments, personal details or credentials.

```json
[
  {
    "repo": "buildproveship/example",
    "kind": "copilot",
    "id": "thread-1",
    "resolved": true,
    "pattern": "stale redirect target"
  },
  {
    "repo": "buildproveship/example",
    "kind": "bugfix",
    "id": "pr-2",
    "merged": true,
    "branch": "bugfix/example",
    "pattern": "stale-redirect-target"
  },
  {
    "repo": "buildproveship/example",
    "kind": "design-audit",
    "id": "audit-3",
    "pattern": "stale redirect target"
  }
]
```

Run `pnpm run evolve:harvest < signals.json` for JSON or `node guardrails/evolve-cli.js --markdown < signals.json` for Markdown. The CLI accepts up to 2,000 rows and two million characters. It ignores ineligible rows, normalizes case and separators, and requires two distinct repository/kind/ID tuples per pattern. Set optional `lesson` or `rule` to the registered identifier for known coverage. Matching uses the lesson register and schema rule IDs. Human reviewers check semantic overlap.

On main, the weekly or manual job reads the latest 100 artifacts per repository, using the optional Actions read-only secret `EVOLUTION_SIGNAL_TOKEN`. Set `EVOLUTION_SIGNAL_REPOS` to comma-separated repository names under buildproveship (default `buildproveship`). Without a token the job produces no proposals. On each source repository's main branch upload an artifact named `evolution-signal-<slug>.json` containing one root file matching that pattern. Keep both the ZIP and JSON under 256,000 bytes. The collector supplies the repository identity.

Only recurring uncovered patterns produce a bundle and an `evolution-proposal` issue. The Coordinator and NEMO owner review the evidence before anyone implements the draft templates. The workflow has no branch, merge or release authority.
