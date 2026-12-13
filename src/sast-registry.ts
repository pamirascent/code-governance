import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { legalDenial, sastBundle } from "./scanner-policy.js";
import { isRecord } from "./measure-common.js";

const rule = z.object({
  rules: z.tuple([
    z.object({
      id: z.string(),
      metadata: z.object({
        license: z.string().min(1),
        "ruleset-version": z.literal(sastBundle.version),
      }),
    }),
  ]),
});
export const bundlePath = join(
  import.meta.dirname,
  "../..",
  sastBundle.directory,
);
export function pinnedRules() {
  const dir = bundlePath;
  const files = readdirSync(dir)
    .sort()
    .map((name) => readFileSync(join(dir, name)));
  if (
    createHash("sha256").update(Buffer.concat(files)).digest("hex") !==
    sastBundle.sha256
  )
    throw new Error(legalDenial);
  return new Map(
    files.map((file) => {
      const { id, metadata } = rule.parse(parse(file.toString())).rules[0];
      return [id, metadata.license];
    }),
  );
}

export function verifySast(root: unknown, bundle: string | undefined) {
  if (!isRecord(root) || bundle !== sastBundle.version)
    throw new Error(legalDenial);
  const rules = pinnedRules();
  function check(id: unknown, metadata: unknown) {
    if (typeof id !== "string" || !rules.has(id)) throw new Error(legalDenial);
    if (
      metadata !== undefined &&
      (!isRecord(metadata) ||
        (Object.hasOwn(metadata, "license") &&
          metadata.license !== rules.get(id)) ||
        (Object.hasOwn(metadata, "ruleset-version") &&
          metadata["ruleset-version"] !== bundle))
    )
      throw new Error(legalDenial);
  }
  if (Object.hasOwn(root, "runs")) {
    if (
      !Array.isArray(root.runs) ||
      !root.runs.length ||
      Object.hasOwn(root, "results") ||
      root.version !== "2.1.0"
    )
      throw new Error(legalDenial);
    for (const run of root.runs as unknown[]) {
      if (
        !isRecord(run) ||
        !isRecord(run.tool) ||
        !isRecord(run.tool.driver) ||
        run.tool.extensions !== undefined ||
        !Array.isArray(run.results)
      )
        throw new Error(legalDenial);
      const driver = run.tool.driver;
      if (
        typeof driver.name !== "string" ||
        driver.name.toLowerCase() !== "semgrep" ||
        (driver.semanticVersion ?? driver.version) !== sastBundle.engine.version
      )
        throw new Error(legalDenial);
      if (
        !Array.isArray(driver.rules) ||
        driver.rules.length !== rules.size ||
        (driver.version !== undefined &&
          driver.version !== sastBundle.engine.version)
      )
        throw new Error(legalDenial);
      const ids = new Set<unknown>();
      for (const r of driver.rules as unknown[]) {
        if (!isRecord(r)) throw new Error(legalDenial);
        check(r.id, r.properties);
        ids.add(r.id);
      }
      if (ids.size !== rules.size) throw new Error(legalDenial);
      const ordered = [...ids];
      for (const r of run.results as unknown[]) {
        if (!isRecord(r)) throw new Error(legalDenial);
        check(r.ruleId, r.properties);
        if (
          r.rule !== undefined ||
          (r.ruleIndex !== undefined &&
            (typeof r.ruleIndex !== "number" ||
              !Number.isInteger(r.ruleIndex) ||
              ordered[r.ruleIndex] !== r.ruleId))
        )
          throw new Error(legalDenial);
      }
    }
    return;
  }
  if (
    root.version !== sastBundle.engine.version ||
    !Array.isArray(root.results)
  )
    throw new Error(legalDenial);
  for (const item of root.results as unknown[]) {
    if (!isRecord(item) || !isRecord(item.extra)) throw new Error(legalDenial);
    const id = item.check_id;
    check(
      typeof id === "string"
        ? id.replace(/^(?:[a-zA-Z0-9_-]+\.)*rules\.semgrep\./, "")
        : id,
      item.extra.metadata,
    );
  }
}
