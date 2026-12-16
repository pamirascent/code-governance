# Official SDKs and libraries: proposed guards (draft)

Draft for the owner's review (RRDPLAT-210). The official-sdk warning implements the JS/TS subset described below. Each row is one root cause from the official-SDK
audit of 6 Dec 2026 (Jira label `official-sdk-audit`), the rule it adds to
`skills/buildproveship-rules/references/owner-rules.md` ("Official SDKs and libraries"), the automated guard proposed
for the shared config so every repo runs it, and whether the same rule should go into the rules the product gives
customers' coding agents (the Design Studio build agent and any Bedrock coding agent).

A new error-level guardrail is a major release of `@pamirascent/code-governance`. Each guard below is measured against
every consumer repo before release, ships first as a warning while the Bugs are fixed, and has a test with a fixture
that the guard must fail.

| Root cause                                  | Bugs                                    | Proposed guard (shared config)                                                                                                                                                                                                                  | Customer agents?                                                                              |
| ------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Cloud CLIs run from code instead of the SDK | RRDSCRUM-1120, RRDPLAT-205, RRDPLAT-209 | Guardrails rule `no-cloud-cli-in-app-code`: `execFile`, `spawn`, `exec` or `subprocess` with program `aws`, `gh`, `az` or `gcloud` in `apps/`, `products/`, `packages/`, `src/`; `scripts/` and `tools/` only with a reasoned allow-list entry. | Yes. Generated customer code should call the cloud's SDK.                                     |
| Hand-built OAuth, PKCE and OIDC             | RRDSCRUM-1121                           | Guardrails rule `no-hand-built-oauth`: the literals `code_challenge`, `code_verifier`, `grant_type`, `/oauth2/token` or `/oauth2/authorize` outside test fixtures.                                                                              | Yes. Customer apps' sign-in is the highest-risk code an agent writes.                         |
| Hand-written token claim checks and decodes | RRDSCRUM-1122                           | Guardrails rule `cognito-verify-with-aws-jwt-verify`: a file that imports `jwtVerify` and reads `token_use` or `client_id`; `split(".")` with `atob` or `base64url` on a token.                                                                 | Yes, worded per identity provider (Cognito: aws-jwt-verify; others: jose).                    |
| Hand-built REST clients and webhook checks  | RRDSCRUM-363, RRDSCRUM-1123             | Guardrails rule `no-hand-built-vendor-rest`: `/rest/api/`, `api.atlassian.com/ex/`, `api.github.com` or `x-hub-signature` HMAC code outside the one client module named in `buildproveship-guardrails.json`.                                    | Yes, as "use the vendor SDK or a client generated from the vendor's OpenAPI spec".            |
| Hand-written input validation               | RRDSCRUM-1124                           | Guardrails rule `no-hand-written-schema`: `Object.keys(...).sort().join(...)` compared with a string literal in non-test code.                                                                                                                  | Yes. Customer APIs validate against their OpenAPI contract.                                   |
| Hand-written parsers (CSV, YAML, ADF)       | RRDPLAT-205, RRDSCRUM-1123              | Guardrails rule `no-hand-written-parser`: a function named like `csvRows`, `parseCsv`, `parseYaml` or `adfToText` when the repo depends on, or npm has, the library.                                                                            | Yes.                                                                                          |
| Hand-written hash routing                   | RRDSCRUM-1125                           | Shared ESLint `no-restricted-syntax`: `addEventListener("hashchange", …)` and `location.hash` reads outside the router module.                                                                                                                  | Yes, for React apps the build agent generates.                                                |
| Sleeps and poll loops in browser tests      | RRDPLAT-206                             | Add `eslint-plugin-playwright` (recommended, `no-wait-for-timeout: error`) to the shared ESLint config for test globs, plus `no-restricted-syntax` on `new Promise(… setTimeout …)` in tests.                                                   | Yes. Customers' tests run on universal-playwright-framework; this also cuts their flaky runs. |
| Digests of `JSON.stringify` output          | RRDPLAT-207                             | Guardrails rule `canonical-digest-only`: `createHash(...).update(JSON.stringify(` and local functions named `canonicalize`, `canonicalJson` or `stableStringify`.                                                                               | Only where customer code signs or compares evidence; otherwise no.                            |
| Hand-composed encryption envelopes          | RRDTDM-42                               | Guardrails rule `no-hand-crypto-envelope`: `createCipheriv`, `createDecipheriv` or `scrypt` outside a reasoned allow-list entry.                                                                                                                | Yes.                                                                                          |
| Workflows that re-implement vendor actions  | RRDPLAT-209                             | Workflow check: a step that `curl`s `ACTIONS_ID_TOKEN_REQUEST_URL` or downloads from `releases.hashicorp.com`. Needs the owner to allow `aws-actions/configure-aws-credentials` and `hashicorp/setup-terraform` (SHA-pinned) in the org first.  | No. This is our own CI.                                                                       |

## The general rule

The first rule ("always use the official SDK, library or supported method", owner, 6 Dec 2026) is also proposed for
the customer agents' rule set, worded the same way. The code-quality skill's rule 3 ("search before you write a
helper") already lists the order to look in; the guards above turn the most common misses into failures.

## Implementation and scope

The shared `official-sdk` syntax warning covers direct JS/TS cloud CLI calls, OAuth parameter construction,
token decoding, vendor URLs, key-list validation, named manual parsers, hash listeners and encryption primitives.
Use the existing digest and component wait checks alongside it. Python, indirect calls, provider-specific claim
semantics and workflow action migration still need review. The table records proposed coverage, not a complete detector.
Apply the SDK-first principle to generated customer code. Keep internal workflow checks in our CI.
Customer policy distribution and owner approval remain separate from this implementation.
