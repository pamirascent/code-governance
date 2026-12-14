// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Regression coverage for ci-curl-unpinned-bearer elif branches, Jenkins triple-quote sh isolation, and strict host:port allowlist matching.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

/** @param {Record<string, string>} files @param {string[]} allowedHosts */
async function ciCurlHits(files, allowedHosts) {
  const root = await repo({
    "buildproveship-guardrails.json": JSON.stringify({
      ciCurl: { allowedHosts },
    }),
    ...files,
  });
  return (await findAll(root))
    .filter((finding) => finding.rule === "ci-curl-unpinned-bearer")
    .map((finding) => `${finding.rule} ${finding.path}:${String(finding.line)}`)
    .sort();
}

const bearerCurl =
  'curl --disable --globoff --proto "=https" -fsS -H "Authorization: Bearer $TOKEN" "$UPLOAD_URL"';
const port8443RegexCheck =
  '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example:8443(/|$) ]] || exit 1';
const jenkinsCurlIndent = `    ${bearerCurl}`;

describe("ci-curl-unpinned-bearer Option B edge cases", () => {
  test("flags elif bypasses while allowing elif where every non-exiting branch validates the same target", async () => {
    assert.deepEqual(
      await ciCurlHits(
        {
          "scripts/elif-bypass.sh": [
            "#!/usr/bin/env bash",
            'if [[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]]; then',
            "  :",
            'elif [[ "$OTHER" == "1" ]]; then',
            "  :",
            "else",
            "  exit 1",
            "fi",
            bearerCurl,
          ].join("\n"),
          "scripts/elif-single-line-bypass.sh": [
            "#!/usr/bin/env bash",
            'if [[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]]; then :; elif [[ "$OTHER" == "1" ]]; then :; else exit 1; fi',
            bearerCurl,
          ].join("\n"),
          "scripts/elif-all-pinned.sh": [
            "#!/usr/bin/env bash",
            'if [[ "$UPLOAD_URL" =~ ^https://a\\.buildproveship\\.example(/|$) ]]; then',
            "  :",
            'elif [[ "$UPLOAD_URL" =~ ^https://b\\.buildproveship\\.example(/|$) ]]; then',
            "  :",
            "else",
            "  exit 1",
            "fi",
            bearerCurl,
          ].join("\n"),
        },
        [
          "uploads.buildproveship.example",
          "a.buildproveship.example",
          "b.buildproveship.example",
        ],
      ),
      [
        "ci-curl-unpinned-bearer scripts/elif-bypass.sh:9",
        "ci-curl-unpinned-bearer scripts/elif-single-line-bypass.sh:3",
      ],
    );
  });

  test("resets validation state across separate Jenkins sh triple-quote blocks", async () => {
    assert.deepEqual(
      await ciCurlHits(
        {
          "products/releases/Jenkinsfile.two-sh-blocks": [
            "withCredentials([string(credentialsId: 'bps-url', variable: 'UPLOAD_URL')]) {",
            "  sh '''",
            '    [[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1',
            "  '''",
            "  sh '''",
            jenkinsCurlIndent,
            "  '''",
            "}",
          ].join("\n"),
          "products/releases/Jenkinsfile.inline-sh-block": [
            "stage('upload') {",
            "  sh ''' [[ \"$UPLOAD_URL\" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1 '''",
            "  sh '''",
            jenkinsCurlIndent,
            "  '''",
            "}",
          ].join("\n"),
        },
        ["uploads.buildproveship.example"],
      ),
      [
        "ci-curl-unpinned-bearer products/releases/Jenkinsfile.inline-sh-block:4",
        "ci-curl-unpinned-bearer products/releases/Jenkinsfile.two-sh-blocks:6",
      ],
    );
  });

  test("enforces exact host and optional port equality against ciCurl.allowedHosts", async () => {
    assert.deepEqual(
      await ciCurlHits(
        {
          "scripts/portless-allow-unapproved-port-regex.sh": [
            "#!/usr/bin/env bash",
            port8443RegexCheck,
            bearerCurl,
          ].join("\n"),
          "scripts/portless-allow-unapproved-port-case.sh": [
            "#!/usr/bin/env bash",
            'case "$UPLOAD_URL" in',
            "  https://uploads.buildproveship.example:8443/*) ;;",
            "  *) exit 1 ;;",
            "esac",
            bearerCurl,
          ].join("\n"),
        },
        ["uploads.buildproveship.example"],
      ),
      [
        "ci-curl-unpinned-bearer scripts/portless-allow-unapproved-port-case.sh:6",
        "ci-curl-unpinned-bearer scripts/portless-allow-unapproved-port-regex.sh:3",
      ],
    );

    assert.deepEqual(
      await ciCurlHits(
        {
          "scripts/explicit-port-regex-ok.sh": [
            "#!/usr/bin/env bash",
            port8443RegexCheck,
            bearerCurl,
          ].join("\n"),
          "scripts/explicit-port-case-ok.sh": [
            "#!/usr/bin/env bash",
            'case "$UPLOAD_URL" in',
            "  https://uploads.buildproveship.example:8443/*) ;;",
            "  *) exit 1 ;;",
            "esac",
            bearerCurl,
          ].join("\n"),
          "scripts/explicit-port-mismatch.sh": [
            "#!/usr/bin/env bash",
            '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example:9443(/|$) ]] || exit 1',
            bearerCurl,
          ].join("\n"),
          "scripts/explicit-port-omitted.sh": [
            "#!/usr/bin/env bash",
            '[[ "$UPLOAD_URL" =~ ^https://uploads\\.buildproveship\\.example(/|$) ]] || exit 1',
            bearerCurl,
          ].join("\n"),
        },
        ["uploads.buildproveship.example:8443"],
      ),
      [
        "ci-curl-unpinned-bearer scripts/explicit-port-mismatch.sh:3",
        "ci-curl-unpinned-bearer scripts/explicit-port-omitted.sh:3",
      ],
    );
  });
});
