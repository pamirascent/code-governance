# Copilot instructions

Read and follow [AGENTS.md](../AGENTS.md): it holds every rule for this repository, and
[docs/working-without-claude.md](../docs/working-without-claude.md) says how to pick up work, check, merge, check the
Dev keeper and ask Rahul for approvals without Claude.

## Architecture ratchet (RRDPLAT-565 / RRDPLAT-566)

- Work in a temporary checkout with `WORK=$(mktemp -d)` and `trap 'rm -rf "$WORK"' EXIT`. Use portable paths. Resolve `@pamirascent:registry=https://registry.npmjs.org` anonymously.
- Use typed configuration, the approved data layer, native fetch and generated TypeScript clients, the Google Gen AI Interactions API and structured logging. Use shared ESLint with Biome or Oxlint for fast feedback, and Ruff, Mypy and Vulture for Python.
- Avoid raw SQL and SQLite drivers, Axios, Hey API, Java OpenAPI Generator, raw Gemini REST or classic generation, urllib.request, platform locks, ThreadingHTTPServer, scattered environment reads and production console calls. Keep generated inventory and copied hook code out of Git.
- Preserve these eight custom domains.

  1. Design Studio generation, lint and export
  2. Release readiness evidence and authority
  3. Test management provenance and case identity
  4. Test data leases, JWE and digests
  5. Runner login approval and evidence ownership
  6. Tokens and UI grammar
  7. Orchestrator data gates, routing and quotas
  8. Governance rule semantics

- Run `bps-arch-guard --staged` before commit, then `bps-arch-guard --base origin/main` for the full comparison. Production files have a 500-line ceiling. Existing debt may only shrink per file and rule. Review reductions from `bps-arch-guard --baseline`. Never raise a ceiling.
- Verify findings against the current revision. Link duplicates and test false positives as valid cases. Cover each confirmed cause and a variant with failing fixtures plus a passing control. Prefer a shared rule, a focused contract test or a safer default. Reserve checklists for judgment calls.
- Require green Linux CI and recursive GitHub Copilot review. Fix valid findings with tests, reply with the commit SHA, resolve threads and re-request review until the current head has zero new findings and zero unresolved threads. Never bypass hooks or merge protections.
