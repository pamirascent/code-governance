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

test("rejects insecure flags even for fixed addresses, append mutations and function-local pins", async () => {
  const pinned = port8443RegexCheck + "\n";
  const fixed = bearerCurl.replace(
    "$UPLOAD_URL",
    "https://uploads.buildproveship.example/api",
  );
  assert.deepEqual(
    await ciCurlHits(
      {
        "auth.sh": 'curl -k -u "$AUTH" https://files.example/upload',
        "a.sh": pinned + bearerCurl + " -k",
        "b.sh": fixed + " --insecure",
        "c.sh": pinned + 'export UPLOAD_URL+="suffix"; ' + bearerCurl,
        "d.sh": "send() {\n" + pinned + ":; }; " + bearerCurl,
        "e.sh": pinned + bearerCurl.replace("-fsS", "-fskS"),
        "ok.sh": pinned + 'echo "; }"; ' + bearerCurl,
        "other.sh": pinned + "OTHER+=x; " + bearerCurl,
      },
      ["uploads.buildproveship.example:8443"],
    ),
    ["a.sh:2", "auth.sh:1", "b.sh:1", "c.sh:2", "d.sh:3", "e.sh:2"].map(
      (x) => "ci-curl-unpinned-bearer " + x,
    ),
  );
});

test("withCredentials requires an exact approved host including port", async () => {
  /** @param {string} host */
  const script = (host) =>
    [
      "withCredentials([string(credentialsId: 'url', variable: 'UPLOAD_URL')]) {",
      "sh '''",
      `node -e 'const u = new URL(process.env.UPLOAD_URL); if (u.protocol !== "https:" || u.username || u.password || u.host !== "${host}" || !u.pathname.startsWith("/api/")) throw Error()' || exit 1`,
      bearerCurl,
      "'''",
      "}",
    ].join("\n");
  assert.deepEqual(
    await ciCurlHits(
      {
        "Jenkinsfile.good": script("files.example"),
        "Jenkinsfile.bad": script("files.example:8443"),
        "Jenkinsfile.other": script("other.example"),
      },
      ["files.example"],
    ),
    [
      "ci-curl-unpinned-bearer Jenkinsfile.bad:4",
      "ci-curl-unpinned-bearer Jenkinsfile.other:4",
    ],
  );
});

test("checks propagated TLS options and OAuth bearer arguments without treating token values as URLs", async () => {
  const fixed = bearerCurl.replace("$UPLOAD_URL", "https://files.example/api");
  const oauth =
    'curl --disable --globoff --proto "=https" --oauth2-bearer "$TOKEN" "$UPLOAD_URL"';
  const pinned = port8443RegexCheck + "\n";
  assert.deepEqual(
    await ciCurlHits(
      {
        "a.sh": 'CURL_OPTS="-k"; ' + fixed.replace("curl ", "curl $CURL_OPTS "),
        "b.sh": 'FLAGS="-sS --insecure"; OPTS="$FLAGS"; ' + fixed + " ${OPTS}",
        "c.sh": oauth,
        "d.sh": oauth.replace('bearer "', 'bearer="'),
        "e.sh": pinned + oauth.replace("--globoff", ""),
        "f.sh": 'OPTS="-k"\n' + pinned + oauth + ' "$OPTS"',
        "ok.sh": pinned + oauth,
        "ok-equals.sh": pinned + oauth.replace('bearer "', 'bearer="'),
        "safe.sh": 'OPTS="-fsS"; ' + fixed + " $OPTS",
        "data.sh": 'DATA="-example -k"; ' + fixed + ' -d "$DATA"',
        "public.sh":
          'OPTS="--insecure"; curl $OPTS https://files.example/public',
      },
      ["uploads.buildproveship.example:8443"],
    ),
    ["a.sh:1", "b.sh:1", "c.sh:1", "d.sh:1", "e.sh:2", "f.sh:3"].map(
      (x) => "ci-curl-unpinned-bearer " + x,
    ),
  );
});
