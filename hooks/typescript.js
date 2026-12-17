import { createRequire } from "node:module";
/** @import ts from "typescript" */
const require = createRequire(import.meta.url);
/** @type {typeof ts | undefined} */
let compiler;
/** @returns {typeof ts} */
export function typescript() {
  return (compiler ??= require("typescript"));
}
