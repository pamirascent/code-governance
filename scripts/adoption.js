export const policy = {
  "pamirascent/code-governance": ["ci / ci"],
  "buildproveship/buildproveship": ["ci / ci", "scan / scan"],
  "buildproveship/program-control": ["ci / ci"],
  "buildproveship/test-management": ["ci / ci"],
  "buildproveship/test-data-management": ["ci / ci"],
  "buildproveship/universal-api-framework": ["ci / ci"],
  "buildproveship/universal-playwright-framework": ["ci / ci"],
  "buildproveship/buildproveship-product-tests": ["ci / ci"],
  "buildproveship/package-publisher": ["ci / ci"],
  "buildproveship/continuous-deployment": ["ci / ci"],
  "buildproveship/universal-appium-framework": ["ci / ci"],
  "buildproveship/frontend-ui": ["ci / ci"],
};

import { readFileSync } from "node:fs";
import { BRANCH_PATTERN } from "../hooks/branch-name.js";

/** @typedef {{branch:string,checks:string[],pr:boolean,queue:boolean,noBypass:boolean,noForce:boolean,noDelete:boolean,jira:string}} Evidence */
/** @param {Record<string,Evidence>} evidence */
export function gaps(evidence) {
  return Object.entries(policy)
    .filter(([slug, required]) => {
      const row = Object.hasOwn(evidence, slug) ? evidence[slug] : undefined;
      return (
        !row ||
        row.branch !== "main" ||
        row.jira !== BRANCH_PATTERN ||
        row.pr !== true ||
        row.queue !== true ||
        row.noBypass !== true ||
        row.noForce !== true ||
        row.noDelete !== true ||
        !Array.isArray(row.checks) ||
        !required.every((check) => row.checks.includes(check))
      );
    })
    .map(([slug]) => slug);
}

if (import.meta.main) {
  const evidence = /** @type {Record<string,Evidence>} */ (
    JSON.parse(readFileSync(0, "utf8"))
  );
  const missing = gaps(evidence);
  if (missing.length)
    throw new Error("Incomplete protection: " + missing.join(", "));
}
