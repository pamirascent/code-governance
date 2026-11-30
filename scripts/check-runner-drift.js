// Compares the live ci-spot scale-up Lambda's INSTANCE_TYPES and RUNNERS_MAXIMUM_COUNT with the defaults in
// infra/ci-runners/variables.tf.
// It ran the old 4 GB list for 2 days after the change merged without `terraform apply` (30 Nov 2026).
// Usage: node scripts/check-runner-drift.js <get-function-configuration.json>
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

/** @param {string} tf */
export function declaredTypes(tf) {
  const block =
    /variable\s+"instance_types"\s*\{[\s\S]*?default\s*=\s*\[([^\]]*)\]/.exec(
      tf,
    );
  if (!block?.[1]) throw new Error("instance_types default not found");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
}

/** @param {string} tf */
export function declaredMax(tf) {
  const block = /variable\s+"max_runners"\s*\{[\s\S]*?default\s*=\s*(\d+)/.exec(
    tf,
  );
  if (!block?.[1]) throw new Error("max_runners default not found");
  return block[1];
}

/** @param {string} json output of `aws lambda get-function-configuration` */
export function liveMax(json) {
  const value = JSON.parse(json)?.Environment?.Variables?.RUNNERS_MAXIMUM_COUNT;
  if (typeof value !== "string")
    throw new Error("RUNNERS_MAXIMUM_COUNT not set on the Lambda");
  return value;
}

/** @param {string} json output of `aws lambda get-function-configuration` */
export function liveTypes(json) {
  const value = JSON.parse(json)?.Environment?.Variables?.INSTANCE_TYPES;
  if (typeof value !== "string")
    throw new Error("INSTANCE_TYPES not set on the Lambda");
  return value.split(",").map((t) => t.trim());
}

/**
 * @param {string[]} declared
 * @param {string[]} live
 * @returns {string | undefined} a drift message, or undefined when they match (order matters: it is the spot priority)
 */
export function drift(declared, live) {
  return declared.join(",") === live.join(",")
    ? undefined
    : `infra/ci-runners/variables.tf declares ${declared.join(",")} but the live Lambda has ${live.join(",")}: run terraform apply`;
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const tf = readFileSync("infra/ci-runners/variables.tf", "utf8");
  const live = readFileSync(positionals[0] ?? "", "utf8");
  const problems = [
    drift(declaredTypes(tf), liveTypes(live)),
    declaredMax(tf) === liveMax(live)
      ? undefined
      : `infra/ci-runners/variables.tf declares max_runners ${declaredMax(tf)} but the live Lambda has RUNNERS_MAXIMUM_COUNT ${liveMax(live)}: run terraform apply`,
  ].filter(Boolean);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("ci-runners settings match the live Lambda");
}
