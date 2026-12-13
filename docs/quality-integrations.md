# Local quality integrations

These opt-in package exports use the existing changed-line and scanner contracts. They do not connect portal accounts, install engines, submit reviews or modify repositories.

## Review and SCM

Pass one changed-line annotation to `reviewChange` from `./pr-review` with an administrator-controlled rule map, matching organization, repository, immutable head and the original line. Only disclose a line and rule instruction authorized for external processing. Redaction is best effort. Supply the API key explicitly at runtime. The Google Gen AI SDK sends an unstored Interaction to the selected model (`gemini-3.5-flash-lite` or `gemini-4-hydrogen`). Missing credentials, ambiguous policies and invalid responses fail closed.

The trusted verifier must apply the frozen patch to an isolated copy of that exact head, check the original line, and run lint, type checking and tests without secrets. A failed check leaves a cited comment without a suggestion. Recheck head and permissions before publishing or applying. The portal owns the button and verifier sandbox.

The [GitLab](../templates/scm/gitlab.yml), [Bitbucket Cloud](../templates/scm/bitbucket.yml) and [Azure DevOps](../templates/scm/azure.yml) examples assume a locked npm dependency on this package and Node 24. Configure Azure Repos branch validation. Run untrusted PRs without credentials. The templates run the ESLint new-code gate with full history on Linux. A skipped ESLint scan fails the pipeline. Preserve the exit status even if reports are absent.

Pass `annotations.json` and its trusted repository, base and head to `inlineQuality` from `./scm-adapters`. Use the GitLab project path, Bitbucket full name or Azure repository ID. GitLab also needs the MR version's diff refs. Only use same-path positions for GitLab. The returned request bodies target MR discussions, PR comments or PR threads respectively. The portal must authenticate events, verify artifact provenance and current revisions, and post comments. Unchanged counts stay separate.

## Language profiles

`scanLanguage` from `./language-adapters` takes committed source files and a matching CycloneDX JSON path plus offline OSV-Scanner JSON at the pinned version. Supply the complete project SBOM and bind the report to its commit. Database freshness, package coverage and origin remain unverified. A malformed report or parse failure cannot produce a clean result. Pass completed streams to `aggregateFindings` with the same scope and files.

Go (.go), C# (.cs), Rust (.rs), Swift (.swift) and Dart (.dart) use function bodies. Complexity starts at one and counts branch tokens, including logical conjunctions and disjunctions. Above ten triggers a warning. Later identical bodies of at least twelve tokens trigger duplication. This heuristic does not measure execution paths. Dependency findings use advisory IDs and native severity. Customer inputs cannot select an alternate engine.

## Advisory reuse

Create a fresh `reuseSession` from `./reuse-analysis` for one trusted viewer and tenant. Only administrators supply policy. Each approved entry names an organization, repository and exact branch. Internal grouping permits individually listed organizations. Customer access requires the same organization throughout. The authorization callback must check current permissions, revision, deletion and credential freshness on every call. Never reuse a session across viewers. Submit complete selected files for each commit. Limits are twenty repositories and eight million bytes combined, plus adapter and syntax limits.

The supported fixture dialects are TypeScript (.ts), JavaScript (.js), Java (.java), Kotlin (.kt), Python (.py) and Bash (.sh). The parser versions in each report define syntax coverage. Unknown extensions and detected syntax errors invalidate the scan. Vendor, generated, build, minified and explicitly excluded files and small symbols are counted as exclusions. Comparisons stay within a language. Token equality ignores comments and spacing. Near matches normalize identifiers by first occurrence. Neither proves equivalent behavior. Review existing package candidates or proposed extractions manually. No gate changes or automatic refactoring follow.

Use the returned generation and match index to record an accepted, dismissed or deferred decision with a reason. In-memory decisions follow matching symbol shapes across file moves within the same selection. Missing matches expire on rescan. Access failure, cancellation and incomplete scans discard evidence. Call `purge` on revocation, expiry or session end. Never persist or log source, fingerprints or returned evidence. Reads check the expiry in epoch milliseconds and permissions again. No AI calls occur during comparison.

The lockfile pins the [ast-grep runtime](https://www.npmjs.com/package/@ast-grep/napi) (MIT) and [language bindings](https://github.com/ast-grep/ast-grep-lang) (ISC). Installed metadata is checked before indexing. Use a dedicated process for dynamic grammar registration. This local evaluation does not authorize hosted deployment, redistribution, or bundling vulnerability databases. Restricted scanners remain subject to BPSCQ-14.

Before rollout, require zero unauthorized disclosures and deterministic fixture replay. Have owners review real samples per language, record useful matches, false positives, correction time, elapsed time and peak memory, and approve thresholds for production. Offline fixtures alone establish no production savings or accuracy.
