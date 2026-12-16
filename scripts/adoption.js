import { readFileSync } from "node:fs";
import { gaps } from "./adoption-policy.js";

const evidence = /** @type {Parameters<typeof gaps>[0]} */ (
  JSON.parse(readFileSync(0, "utf8"))
);
const missing = gaps(evidence);
if (missing.length)
  throw new Error("Incomplete protection: " + missing.join(", "));
