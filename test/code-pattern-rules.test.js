// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: CI curl Authorization: Bearer pinning and hardening checks against throwaway git repos.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { check, findAll, loadConfig } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

/** @param {Record<string, string>} files */
async function hits(files) {
  return (await findAll(await repo(files)))
    .filter((f) => f.rule === "ci-curl-unpinned-bearer")
    .map((f) => `${f.rule} ${f.path}:${String(f.line)}`)
    .sort();
}

/** @param {string} varName */
function bearerCurlLine(varName) {
  return `curl --disable --globoff --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$${varName}"`;
}

/** @param {string} varName @param {string} [host] */
function pinnedCheckExpr(varName, host = "uploads\\.buildproveship\\.example") {
  return `[[ "$${varName}" =~ ^https://${host}(/|$) ]]`;
}

describe("ci-curl-unpinned-bearer (RRDPLAT-608)", () => {
  test("flags parameterized bearer curl URLs missing --disable --globoff or pinned HTTPS hosts", async () => {
    assert.deepEqual(
      await hits({
        "products/releases/Jenkinsfile.runs-1": [
          "sh '''",
          "  curl --proto '=https' -fsS \\",
          '    -H "Authorization: Bearer ${BPS_TOKEN}" \\',
          '    "${BPS_UPLOAD_URL}/api/results"',
          "'''",
        ].join("\n"),
        "scripts/unpinned.sh": [
          "#!/usr/bin/env bash",
          'curl --disable --globoff --proto "=https" -fsS \\',
          '  -H "Authorization: Bearer $TOKEN" \\',
          '  "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/missing-flags.sh": [
          "#!/usr/bin/env bash",
          'case "$UPLOAD_URL" in',
          "  https://uploads.buildproveship.example/*) ;;",
          "  *) exit 1 ;;",
          "esac",
          'curl --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/scheme-only-regex.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" =~ ^https:// ]] || exit 1',
          'curl --disable --globoff -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
        ].join("\n"),
        ".github/workflows/upload.yml": [
          "on: workflow_dispatch",
          "jobs:",
          "  upload:",
          "    runs-on: ubuntu-24.04",
          "    steps:",
          "      - run: |",
          '          curl -fsS -H "Authorization: Bearer ${{ secrets.TOKEN }}" --url "${{ inputs.upload_url }}"',
        ].join("\n"),
        "scripts/marker-assignment.sh": [
          "#!/usr/bin/env bash",
          "PINNED_HOST=https://evil.example",
          "ALLOWED_URL=https://evil.example",
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/unrelated-case.sh": [
          "#!/usr/bin/env bash",
          'case "$BPS_UPLOAD_URL" in',
          "  https://uploads.buildproveship.example/*) ;;",
          "  *) exit 1 ;;",
          "esac",
          bearerCurlLine("UNTRUSTED_URL"),
        ].join("\n"),
        "scripts/reassigned-url.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1',
          'UPLOAD_URL="$UNTRUSTED_INPUT"',
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/unrelated-clause.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" != "" && "https://approved.example/" == "$OTHER" ]] || exit 1',
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/missing-boundary.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example ]] || exit 1',
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/prefix-wildcard-case.sh": [
          "#!/usr/bin/env bash",
          'case "$UPLOAD_URL" in',
          "  https://uploads.buildproveship.example*) ;;",
          "  *) exit 1 ;;",
          "esac",
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/param-transform.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1',
          'UPLOAD_URL="${UPLOAD_URL/approved.example/evil.example}"',
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/header-var.sh": [
          "#!/usr/bin/env bash",
          'HEADER="Authorization: Bearer $TOKEN"; curl --disable --globoff -H "$HEADER" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/header-equals.sh": [
          "#!/usr/bin/env bash",
          'curl --disable --globoff --header="Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/split-bearer-header.sh": [
          "#!/usr/bin/env bash",
          'HEADER_NAME="Authorization:"',
          'HEADER_SCHEME="Bearer"',
          'HEADER="$HEADER_NAME $HEADER_SCHEME $TOKEN"',
          'curl --disable --globoff -H "$HEADER" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/or-branch-bypass.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("UPLOAD_URL")} || ${pinnedCheckExpr("OTHER_URL")} || exit 1`,
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/non-exiting-else.sh": [
          "#!/usr/bin/env bash",
          `if ${pinnedCheckExpr("UPLOAD_URL")}; then :; else echo bad; fi`,
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/non-exiting-multiline-else.sh": [
          "#!/usr/bin/env bash",
          `if ${pinnedCheckExpr("UPLOAD_URL")}; then`,
          "  :",
          "else",
          "  echo error bad url",
          "fi",
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/unscoped-regex-alt.sh": [
          "#!/usr/bin/env bash",
          '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example/|https://evil\\.example ]] || exit 1',
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/missing-proto-redirect.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("UPLOAD_URL")} || exit 1`,
          'curl -L --disable --globoff -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/host-suffix-var.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("UPLOAD_URL")} || exit 1`,
          'curl --disable --globoff --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL.evil/path"',
        ].join("\n"),
      }),
      [
        "ci-curl-unpinned-bearer .github/workflows/upload.yml:7",
        "ci-curl-unpinned-bearer products/releases/Jenkinsfile.runs-1:2",
        "ci-curl-unpinned-bearer scripts/header-equals.sh:2",
        "ci-curl-unpinned-bearer scripts/header-var.sh:2",
        "ci-curl-unpinned-bearer scripts/host-suffix-var.sh:3",
        "ci-curl-unpinned-bearer scripts/marker-assignment.sh:4",
        "ci-curl-unpinned-bearer scripts/missing-boundary.sh:3",
        "ci-curl-unpinned-bearer scripts/missing-flags.sh:6",
        "ci-curl-unpinned-bearer scripts/missing-proto-redirect.sh:3",
        "ci-curl-unpinned-bearer scripts/non-exiting-else.sh:3",
        "ci-curl-unpinned-bearer scripts/non-exiting-multiline-else.sh:7",
        "ci-curl-unpinned-bearer scripts/or-branch-bypass.sh:3",
        "ci-curl-unpinned-bearer scripts/param-transform.sh:4",
        "ci-curl-unpinned-bearer scripts/prefix-wildcard-case.sh:6",
        "ci-curl-unpinned-bearer scripts/reassigned-url.sh:4",
        "ci-curl-unpinned-bearer scripts/scheme-only-regex.sh:3",
        "ci-curl-unpinned-bearer scripts/split-bearer-header.sh:5",
        "ci-curl-unpinned-bearer scripts/unpinned.sh:2",
        "ci-curl-unpinned-bearer scripts/unrelated-case.sh:6",
        "ci-curl-unpinned-bearer scripts/unrelated-clause.sh:3",
        "ci-curl-unpinned-bearer scripts/unscoped-regex-alt.sh:3",
      ],
    );
  });

  test("allows pinned HTTPS host checks with --disable --globoff, hardcoded hosts, and non-bearer curl", async () => {
    assert.deepEqual(
      await hits({
        "scripts/pinned-case.sh": [
          "#!/usr/bin/env bash",
          'case "$BPS_UPLOAD_URL" in',
          "  https://uploads.buildproveship.example/*) ;;",
          "  *) exit 1 ;;",
          "esac",
          'curl --disable --globoff --proto "=https" --tlsv1.2 -fsS \\',
          '  -H "Authorization: Bearer $BPS_TOKEN" \\',
          '  "$BPS_UPLOAD_URL"',
        ].join("\n"),
        ".github/workflows/pinned-regex.yml": [
          "on: workflow_dispatch",
          "jobs:",
          "  upload:",
          "    runs-on: ubuntu-24.04",
          "    steps:",
          "      - run: |",
          '          [[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1',
          '          curl --disable -g --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
        ].join("\n"),
        "scripts/derived-target.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("BPS_UPLOAD_URL")} || exit 1`,
          'TARGET_URL="${BPS_UPLOAD_URL}/api/results"',
          bearerCurlLine("TARGET_URL"),
        ].join("\n"),
        "scripts/or-same-var.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("UPLOAD_URL", "a\\.buildproveship\\.example")} || ${pinnedCheckExpr("UPLOAD_URL", "b\\.buildproveship\\.example")} || exit 1`,
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/exiting-else.sh": [
          "#!/usr/bin/env bash",
          `if ${pinnedCheckExpr("UPLOAD_URL")}; then`,
          "  :",
          "else",
          "  exit 1",
          "fi",
          bearerCurlLine("UPLOAD_URL"),
        ].join("\n"),
        "scripts/query-boundary-var.sh": [
          "#!/usr/bin/env bash",
          `${pinnedCheckExpr("UPLOAD_URL")} || exit 1`,
          'curl --disable --globoff --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL?v=1"',
        ].join("\n"),
        "scripts/literal-host.sh":
          'curl -fsS -H "Authorization: Bearer $TOKEN" "https://api.github.com/repos/$OWNER/$REPO"\n',
        "scripts/no-bearer.sh": 'curl -fsS -o /dev/null "$ORIGIN/"\n',
      }),
      [],
    );
  });

  test("ci-curl-unpinned-bearer is accepted by guardrails config schema allowlist", async () => {
    const root = await repo({
      "buildproveship-guardrails.json": JSON.stringify({
        allow: [
          {
            rule: "ci-curl-unpinned-bearer",
            path: "scripts/upload.sh",
            reason:
              "Synthetic allowlist validation for approved internal runner destination",
          },
        ],
      }),
    });
    assert.equal(loadConfig(root).allow?.length, 1);
  });

  test("ci-curl-unpinned-bearer defaults to warning severity and can be promoted via enforce", async () => {
    const script = [
      "#!/usr/bin/env bash",
      'curl -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"',
    ].join("\n");
    const warnRoot = await repo({ "scripts/upload.sh": script });
    const warnFinding = (await findAll(warnRoot)).find(
      (f) => f.rule === "ci-curl-unpinned-bearer",
    );
    assert.equal(warnFinding?.severity, "warning");
    assert.equal(await check(warnRoot, { staticOnly: true }), 0);

    const errRoot = await repo({
      "buildproveship-guardrails.json": JSON.stringify({
        enforce: ["ci-curl-unpinned-bearer"],
      }),
      "scripts/upload.sh": script,
    });
    const errFinding = (await findAll(errRoot)).find(
      (f) => f.rule === "ci-curl-unpinned-bearer",
    );
    assert.equal(errFinding?.severity, undefined);
    assert.equal(await check(errRoot, { staticOnly: true }), 1);
  });
});
