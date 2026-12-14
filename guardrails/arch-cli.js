#!/usr/bin/env node
import { parseArgs } from "node:util";
import { scan } from "./arch-guard.js";
// pnpm forwards the optional separator before the actual options.
const args = process.argv.slice(2);
if (args.at(0) === "--") args.shift();
const { values } = parseArgs({
  args,
  options: {
    staged: { type: "boolean" },
    baseline: { type: "boolean" },
    base: { type: "string" },
  },
});
if (values.baseline && (values.staged || values.base !== undefined))
  throw new Error("Generate baselines from a full scan only");
const { output, errors } = scan(
  values.staged ?? false,
  values.baseline ?? false,
  values.base,
);
process.stdout.write(output);
if (errors.length) {
  process.stderr.write(errors.join("\n") + "\n");
  process.exitCode = 1;
}
