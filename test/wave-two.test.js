// Test classification: integration
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: warning promotion and syntax boundaries for the four Wave 2 rules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";
const rules = [
  "catch-all-client-error-status",
  "non-canonical-digest-stringify",
  "sync-revoke-object-url",
  "then-two-arg-mount-handler",
];
const cases = [
  "async function handler(){try {await store.save()} catch {return res.status(400).json({})}}",
  "function route(){try {db.write()} catch(e){return Response.json({}, {status:403})}}",
  "const tenantDigest = x => sha256(JSON.stringify(x))",
  "function actorScopeKey(x){return JSON.stringify(x)}",
  "function save(){a.href=url;a.download=name;a.click();URL.revokeObjectURL(url)}",
  "link.href=blob;link.click();link.remove();URL.revokeObjectURL(blob)",
  "import('./app').then(mount, fallback)",
  "ready.then(renderApp, fallback)",
];
test("promotes each warning independently through the shared schema", async () => {
  for (const enforce of [[], rules]) {
    const hits = (
      await findAll(
        await repo({
          "src/routes.ts": cases.join("\n"),
          "buildproveship-guardrails.json": JSON.stringify({ enforce }),
        }),
      )
    )
      .filter((h) => rules.includes(h.rule))
      .sort((a, b) => a.line - b.line);
    assert.deepEqual(
      hits.map((h) => [h.line, h.rule, h.severity]),
      cases.map((_, i) => [
        i + 1,
        rules[Math.floor(i / 2)],
        enforce.length ? undefined : "warning",
      ]),
    );
  }
});
test("ignores typed client errors, unrelated serialization, deferred or different URLs and recovered chains", async () => {
  const source = `
async function handler(){try{await db.read()}catch(e){if(e instanceof Invalid)return res.status(400);return res.status(503)}}
async function decode(){try{await request.json()} catch{return res.status(400)}}
try{JSON.parse(input)}catch{return res.status(400)}
const actorDigest=x=>{log(JSON.stringify(x));return canonicalDigest(x)}
const other=x=>JSON.stringify(x)
link.href=url;link.click();URL.revokeObjectURL(other)
a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),0)
import('./app').then(mount,fallback).finally(clean).catch(report)
ready.then(save,fail)
`;
  assert.deepEqual(
    (
      await findAll(
        await repo({
          "src/app.ts": source,
          "test/example.ts": cases.join("\n"),
        }),
      )
    ).filter((h) => rules.includes(h.rule)),
    [],
  );
});
