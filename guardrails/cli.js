#!/usr/bin/env node
// buildproveship-guardrails: the mechanical half of the buildproveship-code-quality skill.
//
//   buildproveship-guardrails            run every check from the repo root (what pr.yml runs)
//   buildproveship-guardrails --static   only the fast file rules (no knip, no jscpd)
//   buildproveship-guardrails --static --only a.ts --only b.tf   report only findings about those files
//   buildproveship-guardrails sync       write canonical skills into skills/ and clean duplicate .claude/skills/ copies
//   buildproveship-guardrails baseline   print allow entries (with `max`, empty reasons) for today's findings
import { readFileSync } from "node:fs";
import { history } from "./test-first.js";
import { parseArgs } from "node:util";
import { baseline, check, findAll } from "./index.js";
import { checkMergeDuplication } from "./merge-duplication.js";
import { syncSkill } from "./skill.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    static: { type: "boolean", default: false },
    root: { type: "string", default: process.cwd() },
    only: { type: "string", multiple: true },
    skills: { type: "string", multiple: true },
    pack: { type: "string" },
  },
});
const [command = "check"] = positionals;
if (command === "pr") {
  const { pull_request: pr } = JSON.parse(readFileSync(0, "utf8"));
  if (typeof pr.head.sha !== "string" || !/^[a-f0-9]{40}$/.test(pr.head.sha))
    throw new Error("Missing PR head SHA");
  const { changed, errors } = history(
    values.root,
    pr.base.sha,
    pr.body ?? "",
    pr.head.sha,
  );
  for (const error of errors) process.stderr.write(error + "\n");
  const status = await check(values.root, { staticOnly: true, changed });
  process.exitCode = errors.length ? 1 : status;
} else if (command === "merge-duplication") {
  process.exitCode = checkMergeDuplication(positionals.slice(1));
} else if (command === "sync") {
  const include = (values.skills ?? [])
    .flatMap((entry) => entry.split(","))
    .map((name) => name.trim())
    .filter(Boolean);
  const written = await syncSkill(values.root, {
    ...(include.length > 0 ? { include } : {}),
    ...(values.pack ? { pack: values.pack } : {}),
  });
  console.log(`wrote ${written.join(", ")}`);
} else if (command === "baseline") {
  const allow = baseline(await findAll(values.root));
  console.log(JSON.stringify({ allow }, null, 2));
} else if (command === "check") {
  process.exitCode = await check(values.root, {
    staticOnly: values.static,
    ...(values.only ? { only: values.only } : {}),
  });
} else {
  console.error(
    `unknown command "${command}" (use check, sync, baseline or merge-duplication)`,
  );
  process.exitCode = 2;
}
