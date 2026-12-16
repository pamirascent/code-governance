# December 2026 shared toolchain

[The policy snapshot](../presets/tech-radar-2026-12.json) records target versions for consumers. It does not install dependencies, change Renovate permissions or grant network access.

## Adopt

- RRDPLAT-604 pins Node 24.24.0 and pnpm 12.29.0. The Node template falls back to pnpm 12 only without a package manager declaration. Keep npm lockfiles in npm repositories. Use a frozen install for full checks. Reserve targeted dependency filters for lean jobs with verified dependency boundaries.
- RRDPLAT-603 targets Playwright Test 1.66.0 and Vitest 5.1.2. Wave 2B owns deferred, error-filtered nightly retries, shuffle checks and full E2E evidence. Preserve assertions and budgets. Keep MCP local and LLMs out of CI.
- RRDPLAT-606 keeps Renovate validation at 45.32.4. Governance merges stay manual.

## Isolated trials

- Node 26.15.0 passed the four Node template and radar tests on macOS. This smoke check leaves the Linux shard matrix pending. Keep production on 24.
- TypeScript 6.0.3 passed the build and type checks in an isolated copy after a pinned dev dependency install rebuilt the peer graph. ESLint passed on the scanner worker, which still calls createProgram with its compiler host. Replacing only the root compiler symlink left incompatible compiler types in the lint graph. Keep the normal compiler and the peer ceiling below 6.1.0. Hold 7.0.2 per Tech Radar 4 and product-tests #128.
- RRDPLAT-607 limits k6 v2.4.0 to native OpenTelemetry trials. Do not add influxdb or prometheus-rw exporters. Limit cf 1.0.0 and Wrangler 4.171.1 to isolated worker evaluation. The two HTTPS Turnstile origins in the snapshot are candidates for CSP and egress review only. Check exact origins offline before any live trial. No wildcard or production allowlist change is approved.
- Hold Appium 4.1.0, Google ADK 2.5.0, Drizzle 1.0.0-rc.6 and TanStack in the core portal. Wave 2B owns application integration and perf and edge proof.
