# Copilot instructions

Read and follow [AGENTS.md](../AGENTS.md): it holds every rule for this repository, and
[docs/working-without-claude.md](../docs/working-without-claude.md) says how to pick up work, check, merge, check the
Dev keeper and ask Rahul for approvals without Claude.

## Architecture ratchet (RRDPLAT-565 / RRDPLAT-566)

- Work in a temporary checkout with `WORK=$(mktemp -d)` and `trap 'rm -rf "$WORK"' EXIT`. Use portable paths. Resolve `@pamirascent:registry=https://registry.npmjs.org` anonymously.
- Use typed configuration, the approved data layer, native fetch and generated TypeScript clients, the Google Gen AI Interactions API and structured logging. Use shared ESLint with Biome or Oxlint for fast feedback, and Ruff, Mypy and Vulture for Python.
- Avoid raw SQL and SQLite drivers, Axios, Hey API, Java OpenAPI Generator, raw Gemini REST or classic generation, urllib.request, platform locks, ThreadingHTTPServer, scattered environment reads and production console calls. Keep generated inventory and copied hook code out of Git.
- Keep custom logic in eight areas — Design Studio generation, lint and export, release evidence and authority, test provenance and case identity, data leases and JWE digests, runner login and evidence ownership, token and UI grammar, orchestrator data gates, routing and quotas, and governance rule semantics.
- Run `bps-arch-guard --staged` before commit, then `bps-arch-guard --base origin/main` for the full comparison. Production files have a 500-line ceiling. Existing debt may only shrink per file and rule. Review reductions from `bps-arch-guard --baseline`. Never raise a ceiling.
- Verify findings against the current revision. Link duplicates and test false positives as valid cases. Cover each confirmed cause and a variant with failing fixtures plus a passing control. Prefer a shared rule, a focused contract test or a safer default. Reserve checklists for judgment calls.
- Require green Linux CI and recursive GitHub Copilot review. Fix valid findings with tests, reply with the commit SHA, resolve threads and re-request review until the current head has zero new findings and zero unresolved threads. Never bypass hooks or merge protections.
