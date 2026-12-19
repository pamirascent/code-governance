// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: Exercise product guardrails through the repository scanner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findAll } from "../guardrails/index.js";
import { repo } from "./guardrails-repo.js";

/** @type {[string,string,string,string][]} */
const cases = [
  [
    "no-css-blur-paywall",
    "ui/Preview.tsx",
    "const view=locked && <div style={{filter:'blur(4px)',pointerEvents:'none'}}/>",
    "const view=decorative && <div style={{filter:'blur(4px)',pointerEvents:'none'}}/>",
  ],
  [
    "preview-ip-protection-gate",
    "api/index.ts",
    "app.post('/export-code',()=>download())",
    "app.post('/export-code',guard('STAGE2_PAYMENT_REQUIRED'),()=>download())",
  ],
  [
    "no-chatty-swarm-loop",
    "swarm.ts",
    "plan({topology:'mesh',peers:[a,b,c,d,e]})",
    "plan({topology:'hub',agents:6})",
  ],

  [
    "no-local-spec-persistence",
    "web/app.ts",
    "localStorage.spec = spec",
    "localStorage.theme='light'",
  ],
  [
    "no-client-pii-leak",
    "src/api.ts",
    "const serializePublic = member=>({email:member.email})",
    "const serializePublic=member=>({email:maskForRole(member.email)})",
  ],
  [
    "preview-ip-protection-gate",
    "api/routes.ts",
    "router.get('/code/export',()=>download())",
    "router.get('/code/export',()=>guard(STAGE2_PAYMENT_REQUIRED))",
  ],

  [
    "no-self-heal-invariant-override",
    "run.ts",
    "try{assertPII()}catch{return {status:'passed'}}",
    "selfHeal(()=>{assertPII();return true},()=>false)",
  ],
  [
    "no-local-spec-persistence",
    "app/storage.ts",
    "indexedDBStore.put(designSpec)",
    "localStorage.setItem('inspection',inspection)",
  ],
  [
    "preview-ip-protection-gate",
    "preview/vite.config.ts",
    "const config={build:{sourcemap:'inline'}}",
    "const config={build:{sourcemap:dev}}",
  ],
  [
    "preview-ip-protection-gate",
    "api/export-code.ts",
    "export default ()=>download()",
    "export default ()=>guard(STAGE2_PAYMENT_REQUIRED)",
  ],
  [
    "no-anti-copy-drm",
    "TokenView.tsx",
    "const style={userSelect:'none'}",
    "const style={userSelect:'auto'}",
  ],
  [
    "no-css-blur-paywall",
    "starter-free/Preview.tsx",
    "const lockedStyle={backdropFilter:'blur(6px)',pointerEvents:'none'}",
    "const unlockedStyle={filter:'blur(2px)',pointerEvents:'none'}",
  ],

  [
    "no-bare-loading-state",
    "products/web/View.tsx",
    "<p>Loading...</p>",
    "<SingularitySmartWait>Loading...</SingularitySmartWait>",
  ],
  [
    "no-bare-loading-state",
    "app/View.jsx",
    "<p>{'Loading…'}</p>",
    "<p>Loading invoices…</p>",
  ],
  ...[
    "Coming soon",
    "not available yet",
    "Release" + "Ready",
    "RRDSCRUM94",
    "HIVE-1",
  ].map(
    /** @returns {[string,string,string,string]} */
    (s) => [
      "no-coming-soon-ui",
      "src/App.tsx",
      `<Box title="${s}"/>`,
      `/* ${s} */ const id="${s}"`,
    ],
  ),
  [
    "no-coming-soon-ui",
    "web/App.tsx",
    "<div>Coming soon!</div>",
    "<div data-testid='HIVE-1'/>",
  ],
  [
    "no-client-pii-leak",
    "public/serializer.ts",
    "const out={email:member.email}",
    "const out={email:mask(member.email)}",
  ],
  [
    "no-client-pii-leak",
    "consumer/preview.ts",
    "const out={contact:member.phone}",
    "const out={contact:company.phone}",
  ],
  ["no-ap-south-1", "infra/main.tf", 'region = "Mumbai"', 'city = "Mumbai"'],
  [
    "no-ap-south-1",
    "apps/config.ts",
    "const region='ap-south-1'",
    "// region='ap-south-1'",
  ],
  [
    "preview-ip-protection-gate",
    "preview/vite.config.ts",
    "export default {build:{sourcemap:true}}",
    "export default {build:{sourcemap:false}}",
  ],
  [
    "preview-ip-protection-gate",
    "vite.preview.config.ts",
    "defineConfig({build:{sourcemap:'hidden'}})",
    "defineConfig({css:{sourcemap:true}})",
  ],
  [
    "preview-ip-protection-gate",
    "api/code-export.ts",
    "export function POST(){/* STAGE2_PAYMENT_REQUIRED */return zip()}",
    "export function POST(){requirePayment('STAGE2_PAYMENT_REQUIRED');return zip()}",
  ],
  [
    "no-chatty-swarm-loop",
    "orchestration/dag.ts",
    "while(true){await agent.run()}",
    "while(true){if(done)break;await agent.run()}",
  ],
  [
    "no-chatty-swarm-loop",
    "agents/dag.ts",
    "mesh({topology:'peer-to-peer',agents:5})",
    "mesh({topology:'peer-to-peer',agents:4})",
  ],
  [
    "no-css-blur-paywall",
    "starter/preview/locked.tsx",
    "const style={filter:'blur(3px)',pointerEvents:'none'}",
    "const style={filter:'blur(3px)'}",
  ],
  [
    "no-css-blur-paywall",
    "preview/paid.css",
    ".locked{backdrop-filter:blur(5px);pointer-events:none}",
    ".a{filter:blur(3px)} .b{pointer-events:none}",
  ],
  [
    "no-local-spec-persistence",
    "src/cache.ts",
    "localStorage.setItem('spec',json)",
    "localStorage.setItem('theme',theme)",
  ],
  [
    "no-local-spec-persistence",
    "src/store.ts",
    "db.transaction('x').objectStore('results').put(testMatrix)",
    "store.put(theme)",
  ],
  [
    "no-local-spec-persistence",
    "sw.js",
    "cache.put('/tokens',response)",
    "cache.put('/logo',image)",
  ],
  [
    "no-anti-copy-drm",
    "ui/TokenView.tsx",
    "<pre onContextMenu={e=>e.preventDefault()}/>",
    "<pre onContextMenu={e=>track(e)}/>",
  ],
  [
    "no-anti-copy-drm",
    "CodeView.css",
    "pre{user-select:none}",
    "pre{user-select:text}",
  ],
  [
    "no-bps-store-team-id",
    "templates/mobile/project.pbxproj",
    "DEVELOPMENT_TEAM = A123456789;",
    "DEVELOPMENT_TEAM = $(TEAM_ID);",
  ],
  [
    "no-bps-store-team-id",
    "customer/android/build.gradle",
    "storeFile file('release.jks')",
    "storeFile file(keystorePath)",
  ],
  [
    "no-self-heal-invariant-override",
    "src/run.ts",
    "try{assertRBAC()}catch{return true}",
    "try{assertRBAC()}catch(e){throw e}",
  ],
  [
    "no-self-heal-invariant-override",
    "src/ai.ts",
    "selfHeal(()=>assertFinancial(),()=> 'PASS')",
    "selfHeal(()=>assertLayout(),()=> 'PASS')",
  ],
];
for (const [index, [rule, path, bad, good]] of cases.entries()) {
  test(`[POLICY-${String(index + 1)}] ${rule} in ${path}`, async () => {
    const root = await repo(
      {
        [path]: bad,
        ["safe/" + path]: good,
        ["tests/" + path]: bad,
        ["changelog/" + path]: bad,
      },
      { skill: false },
    );
    const hits = (await findAll(root)).filter((f) => f.rule === rule);
    assert.deepEqual(
      hits.map((f) => [f.path, f.line]),
      [[path, 1]],
    );
  });
}
