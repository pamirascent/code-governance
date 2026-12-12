# AI cost optimization & Gemini model routing

Every BuildProveShip agent optimizes AI cost without lowering verification quality by routing to the lowest-cost Gemini tier capable of the step, constraining reasoning depth, maximizing Gemini 4 implicit prompt caching, and enforcing hard token/call budgets.

## Current Gemini model tiers (Interactions API)

Always call the Gemini Interactions API via `google-genai` (Python >= `3.8.0`) or `@google/genai` (TypeScript >= `3.8.0`). Never use deprecated legacy packages or retired `1.5` / `2.0` / `2.5` / `argon` model IDs.

| Tier                                  | Model ID                                                 | `thinking_level`        | Primary Role                                                                                                                           | Never Use For                                                             |
| :------------------------------------ | :------------------------------------------------------- | :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ |
| **Tier 0 — Calibrated Gate**          | `gemini-decision-1` (`v1beta` `client.decisions.create`) | N/A (`0` output tokens) | Closed-ended `noul` (yes/no), `choice`, and `score` rubric gates over text, images, PDFs, or video                                     | Open-ended generation, code edits, or multi-turn tool loops               |
| **Tier 1 — High-Throughput Router**   | `gemini-3.1-flash-lite` / `gemini-3.5-flash-lite`        | `"minimal"`             | Intent classification, orchestrator routing, scanner/log triage, TDM lease checks, UAT budget telemetry                                | Deep security audits or multi-file architecture refactors                 |
| **Tier 2 — Balanced Agentic Default** | `gemini-4-hydrogen`                                      | `"low"` or `"medium"`   | Standard coding, Design Studio v8 translation, Mode 1 exploratory browser loops, Mode 2 Gherkin drafting, PR review, release summaries | Trivial binary gates (use Tier 0/1) or unapproved deep security sign-offs |
| **Tier 3 — Fast Frontier**            | `gemini-4-neon`                                          | `"medium"` or `"high"`  | Complex multi-file refactors, tricky defect root-cause analysis, multi-state visual reference translation                              | Routine triage, polling, or log summarization                             |
| **Tier 4 — Maximum Frontier**         | `gemini-4-carbon`                                        | `"high"`                | Explicit escalation only: security-critical diffs (auth, crypto, IAM, residency), complex architectural proofs                         | Default routing on any agent                                              |

- **Use `thinking_level` string enums (`"minimal"`, `"low"`, `"medium"`, `"high"`).** Raw numeric `thinking_budget` is no longer recommended on Gemini 3.x/4 models.
- **Decisions API (`gemini-decision-1`):** Evaluate up to 1,000 independent rubric/classification questions over shared multimodal context in one pass with zero output tokens instead of `response_format` JSON loops.
- **Image / media generation:** Use `gemini-nano-banana-3` (paid tier, `v1beta` for transparent PNG / `8K` / hard masks / `svg_layering`, `thinking_level` `"medium"` or `"high"` — never `"low"`, omit `max_output_tokens`) or `gemini-nano-banana-2.1` for lightweight conversational edits.

## Prompt caching & context hygiene

- **Gemini 4 implicit caching is automatic** for stateful (`previous_interaction_id`) and stateless requests (`>= 4,096` input token prefix threshold; multi-turn agent loops cache the prior request when adding `>= 2,050` new tokens; explicit TTL cache objects are not supported on Gemini 4).
- **Static prefix first, dynamic tail last:** Order prompts identically across turns: `[1] static system instructions -> [2] canonical role SKILL.md + schema -> [3] dynamic diff/DOM/ticket slice`. Inspect `usage.total_cached_tokens` in telemetry.
- **Minimal context slices:** Never dump entire repositories, raw CI logs, or full Playwright traces into prompts. Run deterministic scripts that emit compact JSON or single-line verdicts, and send only changed hunks or failing DOM subtrees.
- **Multimodal delivery via Files API / URI:** Upload screenshots, PDFs, videos, or HAR bundles via the Gemini Files API (`uri`) rather than repeating inline base64 payloads across turns.

## Hard budget controls & circuit breakers

Every agent configuration must enforce both Antigravity SDK `BudgetConfig` (`BudgetScope.LIFETIME` or `FORWARD_LOOKING`) and Interactions API managed-agent caps:

- **Antigravity SDK (`BudgetConfig`):** set `max_model_calls`, `max_tool_calls`, `max_input_tokens` (checked proactively on net uncached tokens before dispatch), `max_output_tokens`, and `max_total_tokens`. Inspect `StopReason` (`MAX_MODEL_CALLS_EXCEEDED`, `MAX_TOOL_CALLS_EXCEEDED`, `MAX_TOTAL_TOKENS_EXCEEDED`, `RESOURCE_EXHAUSTED`) and halt cleanly without blind retries.
- **Managed Agents (`agent_config`):** set `"max_total_tokens"` (cached tokens excluded) and handle `interaction.status == "incomplete"` by returning a structured partial status and escalating to the parent or human owner.
- **Background long-running tasks:** Use `background=True` with `store=True` (never spin an LLM in a sleep/poll loop).
