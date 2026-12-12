#!/usr/bin/env node
// buildproveship-guardrails: the mechanical half of the buildproveship-code-quality skill.
//
//   buildproveship-guardrails            run every check from the repo root (what pr.yml runs)
//   buildproveship-guardrails --static   only the fast file rules (no knip, no jscpd)
//   buildproveship-guardrails --static --only a.ts --only b.tf   report only findings about those files
//   buildproveship-guardrails sync       write the published skill and its .claude stub into this repo
//   buildproveship-guardrails baseline   print allow entries (with `max`, empty reasons) for today's findings
import { parseArgs } from "node:util";
import {
  HELD_ENV,
  lowerPriority,
  withCheckLockAsync,
} from "../hooks/check-lock.js";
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
if (command === "merge-duplication") {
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
  const runCheck = () =>
    check(values.root, {
      staticOnly: values.static,
      ...(values.only ? { only: values.only } : {}),
    });
  process.exitCode = values.static
    ? await runCheck()
    : await withCheckLockAsync(`guardrails ${values.root}`, async (env) => {
        lowerPriority(env);
        const previous = process.env[HELD_ENV];
        process.env[HELD_ENV] = env[HELD_ENV];
        try {
          return await runCheck();
        } finally {
          if (previous === undefined) delete process.env[HELD_ENV];
          else process.env[HELD_ENV] = previous;
        }
      });
} else {
  console.error(
    `unknown command "${command}" (use check, sync, baseline or merge-duplication)`,
  );
  process.exitCode = 2;
}
