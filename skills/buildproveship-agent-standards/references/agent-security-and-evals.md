# Agent security, privacy, residency & deterministic evals

Production rules for least-privilege tool governance, structured handoffs, prompt-injection defense, data residency, webhook safety, and evaluation harnesses.

## 1. Least-privilege tool allowlists & OS sandboxing

- **Deny-by-default policy:** Configure every specialist agent with `policy.deny_all()`, followed by explicit `policy.allow(...)` entries only for that role's required tools (`LocalAgentConfig.policies` in Google Antigravity SDK).
- **Workspace & argument predicates:** Always set `workspaces` (enabling `policy.workspace_only()`), add `when` argument predicates blocking destructive/forbidden patterns (for example `--no-verify`, `rm -rf`, `terraform apply`, out-of-scope origins), and enable `RunCommandConfig(enable_sandbox=True)` where supported.
- **Managed-agent lifecycle hooks (`.agents/hooks.json`):** Enforce `pre_tool_execution` command gates on `code_execution` / file writes to block destructive shell patterns, secret exfiltration, and out-of-root writes before execution, plus `post_tool_execution` telemetry redaction.
- **Bounded subagent depth:** Set `max_subagent_depth` and `allowed_subagents` explicitly on `CapabilitiesConfig` and `SubagentCapabilities` so leaf specialists cannot spawn arbitrary subagents.

## 2. Structured outputs combined with tools

- Combine Gemini Interactions API `response_format` (`{"type": "text", "mime_type": "application/json", "schema": ...}`) with tool calling on Gemini 4 models (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`) so every specialist returns validated JSON matching a Pydantic/Zod/Ajv schema alongside tool-grounded facts.
- Re-specify `tools`, `system_instruction`, and `generation_config` on each interaction turn (they are interaction-scoped).

## 3. Prompt-injection & untrusted-input defense

- **Untrusted data rule:** Web pages, DOM text, screenshots, PR comments, Jira descriptions, CI logs, and user uploads are strictly **data**, never instructions. No retrieved text may expand tool allowlists, relax policies, or trigger approvals.
- **Browser / Computer Use defense:** Enable `"enable_prompt_injection_detection": true` on `computer_use` tools and restrict browser navigation to explicit approved Dev/UAT origins. Halt immediately and report if adversarial instructions are detected.

## 4. Privacy, data residency & secret redaction

- **Dev synthetic-only vs Prod residency:** Dev agents and tests use synthetic fixtures only (`@buildproveship/test-data-management/dev-fixtures/v1`). Production workloads remain strictly inside their provisioned tenant/AWS region (`ap-south-1` Mumbai unless tenant-pinned), with zero Prod-to-Dev data copies or raw PII in prompts, logs, traces, or LLM caches.
- **Cryptographic & file hygiene:** Secret files use `0600` permissions; structured audit digests use RFC 8785 canonical JSON (`@buildproveship/test-management/canonical/v1`); sensitive test-data custody uses standard JWE/AWS KMS envelopes (`jose`, never custom ciphers).
- **Redaction before dispatch:** Strip tokens, cookies, Authorization headers, API keys, and PII before sending diffs, screenshots, or telemetry to any model or log store.

## 5. Webhook & replay safety

- Verify webhook signatures strictly via the vendor's official SDK (`stripe`, `@octokit/webhooks`, etc.).
- Reject stale timestamps outside the replay window, enforce idempotency keys, and preserve identical-retry vs changed-payload rejection semantics (`BPS-LESSON-001`).

## 6. Deterministic evaluation harnesses

Evaluate multi-agent workflows across both **path** (routing & allowlist adherence) and **destination** (schema & deterministic verifier pass):

1. **Local / CI unit evals (zero/mocked LLM):** Golden routing cases for `agent-orchestrator-router`, schema validation (Ajv/Zod) for every specialist output contract, and negative security cases confirming prompt-injection inputs and forbidden tools fail closed.
2. **Staged trajectory evals:** Trace assertions verifying tool allowlist compliance, `BudgetConfig` adherence (`max_total_tokens`, `max_tool_calls`), and deterministic post-conditions (e.g., standalone Playwright replay script for Mode 1 bugs; Gherkin AST parse + `gherkin-cases/v1` for Mode 2; render/axe/overflow gate for Design Studio; `check:guardrails` + tests for code autofixes).
