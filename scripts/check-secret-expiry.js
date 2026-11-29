// Lists registry secrets that are due for rotation. Exit 1 and print a Markdown report when any are due.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DAY = 86_400_000;

/**
 * @param {{ warnDays: number, secrets: Array<{ name: string, where: string, source: string, rotated: string, maxAgeDays: number }> }} registry
 * @param {Date} now
 */
export function dueSecrets(registry, now) {
  return registry.secrets
    .map((s) => {
      const rotated = new Date(`${s.rotated}T00:00:00Z`);
      if (Number.isNaN(rotated.getTime()))
        throw new Error(`Bad rotated date for ${s.name}`);
      const daysLeft = Math.ceil(
        (rotated.getTime() + s.maxAgeDays * DAY - now.getTime()) / DAY,
      );
      return { ...s, daysLeft };
    })
    .filter((s) => s.daysLeft <= registry.warnDays);
}

/** @param {ReturnType<typeof dueSecrets>} due */
export function report(due) {
  return due
    .map(
      (s) =>
        `- **${s.name}** (${s.where}): ${s.daysLeft < 0 ? `${-s.daysLeft} days overdue` : `${s.daysLeft} days left`}. Rotate via: ${s.source}`,
    )
    .join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const registry = JSON.parse(
    readFileSync(new URL("./secret-registry.json", import.meta.url), "utf8"),
  );
  const due = dueSecrets(registry, new Date());
  if (due.length > 0) {
    console.log(report(due));
    process.exit(1);
  }
}
