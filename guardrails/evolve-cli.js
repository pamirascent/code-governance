#!/usr/bin/env node
import { parseArgs } from "node:util";
import { catalog, harvest, markdown } from "./evolve.js";

async function main() {
  const { values } = parseArgs({ options: { markdown: { type: "boolean" } } });
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.length > 2000000) throw new Error("Oversized input");
  }
  const proposals = harvest(JSON.parse(data), await catalog());
  process.stdout.write(
    values.markdown
      ? markdown(proposals)
      : JSON.stringify(proposals, null, 2) + "\n",
  );
}
main().catch(() => {
  process.stderr.write(
    "Cannot build proposal. Check the catalog and bounded JSON signal array.\n",
  );
  process.exitCode = 1;
});
