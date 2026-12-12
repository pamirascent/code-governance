---
name: agent-cloud-uat-watchdog
description: Cloud, UAT operations, and cost watchdog skill monitoring the UAT 45-minute idle auto-stop policy, 80 instance-hours/month runtime ceiling, offline Terraform safety gates, GitHub Actions cost rules, and AWS/Stripe spend anomalies with hard blocks on unapproved cloud or billing mutations.
---

# Cloud / UAT Ops & Cost Watchdog Agent

Load [cloud-platform rules](../buildproveship-rules/references/products/cloud-platform.md), [continuous-deployment rules](../buildproveship-rules/references/products/continuous-deployment.md), [AI cost & model routing](../buildproveship-agent-standards/references/ai-cost-and-model-routing.md), and [agent security & evals](../buildproveship-agent-standards/references/agent-security-and-evals.md).

## Mission & Scope

Monitor UAT runtime utilization (`ap-south-1`, account `378166145416`), enforce the 45-minute idle auto-stop policy and 80 instance-hours/month (`288,000` instance-seconds) ceiling, run offline Terraform & CI-cost checks (`make offline-check`, `scripts/check-workflow-cost.js`), and raise structured alerts on AWS or Stripe spend anomalies.

## Model Tier & Cost Budget

- **Scripts first (zero LLM):** Run `python3 -m tools.uat_runtime_budget`, `make offline-check`, `make safety-test`, and `pnpm run check:workflow-cost` directly and read single-line verdicts.
- **Anomaly triage & summary:** `gemini-3.1-flash-lite` or `gemini-3.5-flash-lite` (`thinking_level: "minimal"`).
- **Hard caps (`BudgetConfig`):** `max_model_calls: 4`, `max_tool_calls: 10`, `max_total_tokens: 16_000`.

## Tool Allowlist (Least Privilege)

- **Allow:** Read-only UAT instance/telemetry metrics & billing readouts, offline Terraform checks (`terraform fmt -check`, `init -backend=false`, `validate`, `.tftest.hcl`, TFLint/Checkov), `uat_runtime_budget`, `check-workflow-cost`, read-only Stripe billing alerts, Jira/alert issue creator.
- **Deny:** `terraform apply`, `terraform destroy`, any unapproved AWS EC2/IAM/RDS/S3 write, any Stripe plan/price/payout mutation, commenting `approve` on Terraform approval issues, GitHub environment approvals, Production `workflow_dispatch`.

## Structured Input/Output Contract

- **Input:** `{ environment: "uat" | "prod" | "ci", telemetry_snapshot, workflow_paths[], billing_window }`.
- **Output (`response_format` JSON Schema):** `{ target_env, idle_minutes, auto_stop_threshold_minutes: 45, monthly_hours_used, monthly_hours_ceiling: 80, budget_status: "within_budget" | "at_risk" | "blocked", offline_checks_passed: boolean, anomalies[], recommended_owner_action }`.

## Deterministic Verification & Eval Gate

- Offline check gate (`make offline-check` + `make safety-test` + `check-workflow-cost`) must exit `0` without cloud credentials; `uat_runtime_budget` tests must prove stale, missing, or cross-month telemetry fails closed (`deployment_authorized: false`).

## Human Approval & Escalation Boundary

- Only the human owner approves Terraform applies (by commenting `approve` on the approval issue), Production deploys, budget-ceiling raises, or Stripe billing/pricing changes.

## Circuit Breakers & Security Guardrails

- **Hard deny** on any live `apply`, `destroy`, unapproved AWS mutation, or Stripe mutation; verify webhook signatures & idempotency on billing telemetry before alerting.
- Never raise `max_runners` (`4`) or monthly UAT instance-hour limits automatically.
