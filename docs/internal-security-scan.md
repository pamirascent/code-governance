# Internal security scan

Only repositories owned by the BuildProveShip organization can run this workflow.
Pin the reusable workflow to a reviewed 40-character commit SHA. Grant the calling
job only `contents: read` and `security-events: read`. Pass no secrets or inputs.
Use an ordinary pull request event with a draft skip and per-PR concurrency.
Require the scan job in branch protection.

The workflow checks the immutable owner ID before checkout. Use it only for
internal code. Customer workloads must use [quality-scan.yml](../.github/workflows/quality-scan.yml),
which applies the [customer license policy](scanner-licensing.md) for every owner.

Semgrep CE fetches the live Registry default pack with metrics off. Trivy scans
the checked-out tree for vulnerabilities, secrets and misconfiguration. OSV-Scanner
and pnpm read a copy of the root pnpm lockfile without repository registry settings.
OSV and npm receive package metadata. Review that disclosure before enabling the job.
Only the public pnpm archive is cached. No dependencies from the project are installed.

A missing or symlinked root lockfile fails setup. A finding fails the job while
the remaining scans continue. Fix findings in the caller and rerun. For network
errors, restore connectivity and rerun. For a digest mismatch, verify the upstream
release independently before updating the version, digest and cache key together.
