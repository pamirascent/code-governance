# Cloud Agent & Dev Container Environments

Every BuildProveShip repository targets a 100% cloud-native, zero-Mac-dependency developer experience. Any agent or engineer on GitHub Copilot Coding Agent, ChatGPT Codex, GitHub Codespaces, VS Code Dev Containers, GitHub Actions, or a local laptop must be able to clone, install, verify, and open PRs without macOS paths, external volumes, or manual workarounds.

## 1. GitHub Copilot Coding Agent (`.github/workflows/copilot-setup-steps.yml`)

- Node/pnpm repositories copy `templates/copilot-setup-steps.yml` (pinned `ubuntu-24.04`, `.nvmrc` Node version, `corepack enable`, lockfile-keyed pnpm store cache, pinned `install-gitleaks`, `pnpm install --frozen-lockfile --ignore-scripts`, and `pnpm run prepare`).
- Terraform repositories (`cloud-platform`) mirror `platform-checks.yml` on `ubuntu-24.04` with pinned Terraform (`1.13.5`), Python (`3.12`), cached `.platform-tools`, and `make platform-tools` so `make offline-check` and `make safety-test` run natively.

## 2. ChatGPT Codex Cloud Environments

1. **Repository access:** Connect the GitHub App with PR-write permission for the target repository so Codex can branch from `main`, push commits, and open draft PRs.
2. **Container setup script:**
   - Node/pnpm repositories:
     ```bash
     corepack enable
     pnpm install --frozen-lockfile --ignore-scripts
     pnpm run prepare
     ```
   - Terraform repositories:
     ```bash
     make platform-tools
     ```
3. **Registry authentication (`@pamirascent/code-governance`):**
   - **Target state (zero token):** Once `@pamirascent/code-governance` Trusted Publishing is enabled on `registry.npmjs.org` (`ENABLE_NPMJS_PUBLISH=true`), public installs from `https://registry.npmjs.org` require **no token** (`npm`/`pnpm` fetch `@pamirascent/code-governance` anonymously).
   - **Temporary bridge during transition:** While any `.npmrc` or lockfile still resolves `@pamirascent` or `@buildproveship` against `https://npm.pkg.github.com`, provide a read-only `NODE_AUTH_TOKEN` (GitHub PAT with `read:packages` scope) in the Codex environment secrets:
     ```bash
     export NODE_AUTH_TOKEN="<github-read-packages-pat>"
     ```

## 3. GitHub Codespaces & VS Code Dev Containers (`.devcontainer/devcontainer.json`)

- **Node 24 repositories:** Start from `templates/devcontainer-node.json` (Ubuntu 24.04, Node 24, `gh` CLI, `corepack` / pnpm, checksum-verified `gitleaks` 8.30.1, `TMPDIR=/tmp`, `pnpm install --frozen-lockfile --ignore-scripts && pnpm run prepare`). Repos running Playwright E2E/component tests also add `pnpm exec playwright install --with-deps chromium` and `PLAYWRIGHT_BROWSERS_PATH=.cache/ms-playwright`.
- **Terraform repositories:** Start from `templates/devcontainer-terraform.json` (Ubuntu 24.04, Terraform `1.13.5`, TFLint `0.65.0`, Python `3.12`, `gh` CLI, `make platform-tools`, `TMPDIR=/tmp`).

## 4. One-Time Owner Setup for `npmjs.org` Trusted Publishing

`.github/workflows/release.yml` dual-publishes `@pamirascent/code-governance` to GitHub Packages and, when repository variable `ENABLE_NPMJS_PUBLISH` equals `true`, to public `https://registry.npmjs.org` via npm OIDC Trusted Publishing (`id-token: write`, `--provenance`, zero stored `NPM_TOKEN`).

1. **Create/open the `@pamirascent` scope on npmjs.org:** Sign in to <https://www.npmjs.com>, create or open the `@pamirascent` organization, and open **Package Settings -> Trusted Publisher** for `@pamirascent/code-governance` (or add the organization Trusted Publisher before first publish).
2. **Link the GitHub Actions workflow:** Select **GitHub Actions**, set Organization/Owner to `pamirascent`, Repository to `code-governance`, and Workflow filename to `release.yml` (leave Environment blank).
3. **Enable the dual-publish gate:** In GitHub (`pamirascent/code-governance` -> **Settings -> Secrets and variables -> Actions -> Variables**), create repository variable `ENABLE_NPMJS_PUBLISH` with value `true`. New `package.json` version bumps on `main` will dual-publish automatically; to backfill an already-tagged release (such as `v14.31.0`), trigger the `Release` workflow with `backfill_npmjs_tag`:
   ```bash
   gh workflow run release.yml --repo pamirascent/code-governance --ref main -f backfill_npmjs_tag=v14.31.0
   ```
