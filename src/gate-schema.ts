import { z } from "zod";
import { engineIds, severityLevels } from "./quality-scan.js";
import { isSafeRelativePath } from "./adapter-envelope.js";
import { maxExceptionDays } from "./gitleaks-adapter.js";

const text = z.string().trim().min(1);
const version = z
  .string()
  .regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u);
const percent = z.number().min(0, "0 to 100").max(100, "0 to 100");
const onUnknown = z.enum(["fail", "report"]);
const engine = z.enum(engineIds, { error: "unknown engine" });

export const gateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name: text,
  version,
  basis: text,
  newIssues: z.strictObject({ failOnSeverity: z.enum(severityLevels) }),
  secrets: z.strictObject({ maxFindings: z.int().nonnegative() }),
  requiredEnginesMustComplete: z.literal(true),
  advisoryEngines: z
    .array(engine, { error: "must be an array" })
    .superRefine((items, ctx) => {
      for (const [i, id] of items.entries()) {
        if (items.indexOf(id) !== i)
          ctx.addIssue({ code: "custom", message: "repeats " + id });
        if (!items.slice(i + 1).includes(id) && id !== "prettier")
          ctx.addIssue({
            code: "custom",
            message: "cannot disable a required engine",
          });
      }
    })
    .optional(),
  newCodeCoverage: z.strictObject({ minPercent: percent, onUnknown }),
  newCodeDuplication: z.strictObject({ maxPercent: percent, onUnknown }),
});

export const reviewedException = z
  .strictObject({
    schemaVersion: z.literal(1),
    gateVersion: version,
    tenantId: text,
    repository: text,
    engine,
    fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
    path: z.string().refine(isSafeRelativePath),
    ruleId: text,
    reviewedBy: text,
    reason: text,
    reviewedAt: z.iso.date(),
    expiresAt: z.iso.date(),
    revoked: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.expiresAt > value.reviewedAt &&
      Date.parse(value.expiresAt) - Date.parse(value.reviewedAt) <=
        maxExceptionDays * 86400000,
    "Invalid exception period",
  );

export function activeException(input: unknown, now: Date) {
  const value = reviewedException.parse(input);
  const today = now.toISOString().slice(0, 10);
  if (value.revoked || today < value.reviewedAt || today >= value.expiresAt)
    throw new Error("Inactive exception");
  return value;
}
