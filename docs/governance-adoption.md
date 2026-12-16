# Shared governance adoption

Run `node scripts/adoption.js < evidence.json` offline. Supply a JSON object keyed by exact owner/repository. Each value contains:

- `branch` equal to `main` and `checks` listing required status contexts. Preserve extra checks.
- Boolean `pr`, `queue`, `noBypass`, `noForce`, `noDelete` confirmed from active protections including administrator access.
- `jira` equal to the developer branch regex exported as `BRANCH_PATTERN` by `hooks/branch-name.js`. Verify branch creation rules separately from main protection. Exclude main, dependency bots and merge queue refs. Preserve pre-cutoff branches and PRs during rollout.

The check reports incomplete repositories and exits nonzero. Omit unverified fields. This is a comparison of supplied evidence, not live attestation. Refresh the roster when a repository transfers or is created.

## Read-only inventory on 16 December 2026

GitHub main branch and effective rules snapshots, root package ranges and PR workflow inspection. All returned PR, deletion and non-fast-forward rules. No merge queue appeared in these rules. Confirm classic protections, bypass actors and branch-name rules separately. No reusable workflow calls observed in the inspected pr.yml files. A dash means unverified or absent.

| Repository                                    | Main revision                            | Governance range | Required contexts    | PR workflow |
| --------------------------------------------- | ---------------------------------------- | ---------------- | -------------------- | ----------- |
| pamirascent/code-governance                   | 7ba3523777229cb06d13fd54104cc7ca3a90101a | 14.36.0          | ci / ci              | local       |
| buildproveship/buildproveship                 | 36a550f694ca86eec72852f618d477a7bdf008b8 | ^14.31.0         | ci / ci, scan / scan | local       |
| buildproveship/program-control                | 70e2638b767c52a89011c0d673060631203869ec | -                | -                    | -           |
| buildproveship/test-management                | d45436cbd58cf0810dae48f8c2a10d6191bf9c2e | ^14.36.0         | ci / ci              | local       |
| buildproveship/test-data-management           | 4504d43c8ce5e558c7d40b469cf46209387e1dce | ^14.32.0         | ci / ci              | local       |
| buildproveship/universal-api-framework        | c6f6040aabaaa52e323a5e02f1eca473e58590fc | ^14.32.0         | ci / ci              | local       |
| buildproveship/universal-playwright-framework | 642a0690244547c1c1329a0d346c4c655f229095 | ^14.32.0         | ci / ci              | local       |
| buildproveship/buildproveship-product-tests   | c38d6de0d2c1ebdc62a4a0c54035b1bb462a5d05 | ^14.36.0         | ci / ci              | local       |
| buildproveship/package-publisher              | 3994a9246322b313158363e11abd319618fff9b0 | ^14.36.0         | -                    | -           |
| buildproveship/continuous-deployment          | b77d553dc90a2bf8cec616de7a839cdcb635264a | ^14.36.0         | ci / ci              | local       |
| buildproveship/universal-appium-framework     | 3aa3db553ed058f7c29c7a139b1a21db51634c12 | ^14.32.0         | ci / ci              | local       |
| buildproveship/frontend-ui                    | 840b6876782f16f8c8eb381ba86c2928beddf411 | ^14.32.0         | ci / ci              | local       |

For every row, compatibility and hosted cost evidence remain pending a Rahul-approved pilot. Keep existing checks and Config entry points until dependency removal is proved. Code Quality remains separate. Replace consumer JSX workarounds only after package release, consumer upgrade, seeded hooks and accessibility tests, and before/after lint measurements. ESLint owns JSX and hooks. Oxlint supplies no duplicate React plugin. The old-brand guard covers Markdown and MDX prose with history, identifier, code, URL and reasoned path exceptions.
