/*
Test classification: unit
Review status: Not Reviewed
Evidence: synthetic
Scope: PR metadata, annotations, suggestion verification and offline SDK interactions.
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { reviewChange, type ReviewRequest } from "../src/pr-review.js";
import { inlineQuality } from "../src/scm-adapters.js";
const head = "a".repeat(40),
  base = "b".repeat(40),
  repository = "org/demo";
const annotation = {
  path: "src/index.ts",
  start_line: 3,
  end_line: 3,
  annotation_level: "failure" as const,
  title: "eslint / no-var",
  message: "Avoid var",
};
const scan = {
  head,
  base,
  repository,
  annotations: [annotation],
  unchangedCount: 5,
};
const policy = {
  org: "org",
  revision: "v2",
  rules: [
    { id: "immutable", title: annotation.title, instruction: "Prefer const" },
  ],
};
const green = { lint: true, typecheck: true, tests: true };
const replacement = "  const a = 1;";
const request: ReviewRequest = {
  apiKey: "fixture",
  policy,
  repository,
  head,
  annotation,
  original: "  var a = 1;",
  model: "gemini-3.5-flash-lite",
  verify: (patch) => {
    assert.deepEqual(patch, {
      repository,
      head,
      path: annotation.path,
      line: 3,
      original: request.original,
      replacement,
    });
    return Promise.resolve(green);
  },
};
const mock = () =>
  Promise.resolve({
    status: "completed",
    output_text: JSON.stringify({ explanation: "Use const", replacement }),
  });
await test("verified suggestion is immutable and cited from org policy", async () => {
  for (const model of ["gemini-4-hydrogen", request.model] as const) {
    const result = await reviewChange({ ...request, model }, (params) => {
      assert.equal(params.model, model);
      assert.equal(params.store, false);
      assert.ok(params.input.includes(request.original));
      return mock();
    });
    assert.equal(result.citation, "org/immutable@v2");
    assert.match(result.body, /```suggestion/);
    assert.ok("patch" in result);
  }
  for (const field of Object.keys(green)) {
    const result = await reviewChange(
      {
        ...request,
        verify: () => Promise.resolve({ ...green, [field]: false }),
      },
      mock,
    );
    assert.ok(!("patch" in result));
    assert.doesNotMatch(result.body, /suggestion/);
  }
});
await test("credentials, trusted rule, model and response are required", async () => {
  for (const delta of [
    { apiKey: " " },
    { policy: { ...policy, org: "another" } },
    { policy: { ...policy, rules: [] } },
    { model: "unknown" as never },
    { annotation: { ...annotation, path: "../out" } },
  ]) {
    await assert.rejects(reviewChange({ ...request, ...delta }, mock));
  }
  await assert.rejects(
    reviewChange(request, () =>
      Promise.resolve({
        status: "completed",
        output_text: JSON.stringify({
          replacement,
          explanation: "x",
          tests: true,
        }),
      }),
    ),
    /Review unavailable/,
  );
  await assert.rejects(
    reviewChange(request, () => Promise.reject(new Error("secret"))),
    /^Error: Review unavailable$/,
  );
});
const gitlab = {
  project: { path_with_namespace: repository },
  object_attributes: { iid: 7, last_commit: { id: head } },
};
const refs = { base_sha: base, start_sha: base, head_sha: head };
const bitbucket = {
  repository: { full_name: repository },
  pullrequest: {
    id: 7,
    source: { commit: { hash: head } },
    destination: { commit: { hash: base } },
  },
};
const azure = {
  resource: {
    repository: { id: repository },
    pullRequestId: 7,
    lastMergeSourceCommit: { commitId: head },
    lastMergeTargetCommit: { commitId: base },
  },
};
await test("provider payloads preserve new-code lines and unchanged counts", () => {
  for (const [provider, payload, anchor] of [
    ["gitlab", gitlab, '"new_line":3'],
    ["bitbucket", bitbucket, '"to":3'],
    ["azure", azure, '"rightFileStart":{"line":3'],
  ] as const) {
    const result = inlineQuality(provider, payload, scan, refs);
    assert.equal(result.target.number, 7);
    assert.equal(result.unchangedCount, 5);
    assert.equal(result.comments.length, 1);
    assert.ok(JSON.stringify(result.comments).includes(anchor));
    assert.throws(
      () => inlineQuality(provider, payload, { ...scan, head: base }, refs),
      /Stale/,
    );
    assert.throws(() => inlineQuality(provider, {}, scan, refs));
    const template = readFileSync(
      new URL("../../templates/scm/" + provider + ".yml", import.meta.url),
      "utf8",
    );
    assert.ok(parse(template));
    assert.match(template, /--base /);
    assert.match(template, /--enforce true/);
    assert.match(template, /e.status==="completed"/);
  }
  assert.throws(
    () => inlineQuality("gitlab", gitlab, scan, { ...refs, head_sha: base }),
    /Stale/,
  );
});
