---
name: buildproveship-agent-standards
description: Shared architecture, AI cost-optimization, model routing, tool-allowlist security, prompt-injection defense, deterministic evaluation, and recursive Copilot PR review standards for all BuildProveShip specialized agents. Load before designing, invoking, or reviewing any production agent workflow.
---

# BuildProveShip agent standards

Canonical cross-agent operating contract aligned with the Google Antigravity SDK (`LocalAgentConfig`, `SubagentConfig`, `BudgetConfig`, `policy.*`, `.agents/hooks.json`) and the Gemini Interactions API (`google-genai` / `@google/genai` >= `3.8.0`).

## Architecture pattern (Coordinator + Narrow Specialists)

- **No monolithic agents.** A single agent holding dozens of tools suffers attention dilution and runaway token spend. Use a lean Coordinator/Router (`agent-orchestrator-router`) delegating to narrow specialist subagents wrapped via `AgentTool` / `SubagentConfig` with explicit `allowed_subagents` and bounded `max_subagent_depth`.
- **Shared session state over prose dumps.** Pass compact artifact IDs, file scopes, and structured JSON envelopes instead of copying large logs or full repositories across turns.
- **Deterministic scripts first.** Run local linters, guardrails, unit tests, and budget evaluators via deterministic scripts before invoking any LLM.
- **Strict human approval boundaries.** Agents never approve designs, mark tests `Reviewed`/`Approved`, sign off releases, run `terraform apply`/`destroy`, or trigger unapproved Production/billing mutations.

## Shared references (load by need)

- **AI cost & model routing:** [references/ai-cost-and-model-routing.md](references/ai-cost-and-model-routing.md) — Gemini 4 / 3.5 / Decision 1 model tiers, `thinking_level` enum, implicit prompt caching (`>= 4,096` static prefix), Files API multimodal delivery, and `BudgetConfig` circuit breakers.
- **Recursive Copilot PR review gate:** [references/recursive-pr-review-gate.md](references/recursive-pr-review-gate.md) — fast/targeted non-repeated PR checks, push-once discipline, recursive `copilot-pull-request-reviewer[bot]` review loop until 0 new findings & 0 unresolved threads, and `merge-proof`.
- **Security, privacy, residency & evals:** [references/agent-security-and-evals.md](references/agent-security-and-evals.md) — `policy.deny_all()` allowlists, `when` predicates, OS sandboxing, `.agents/hooks.json`, prompt-injection detection, Dev synthetic vs Prod residency, webhook replay safety, and local/trajectory eval harnesses.
