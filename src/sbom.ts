import { z } from "zod";

const text = z.string().trim().min(1);
const license = z.union([
  z.object({ expression: text, license: z.never().optional() }),
  z.object({
    expression: z.never().optional(),
    license: z
      .object({ id: text.optional(), name: text.optional() })
      .refine((v) => !(v.id && v.name)),
  }),
]);
const component = z.object({
  name: text,
  version: text.optional(),
  licenses: z.array(license).optional(),
  get components(): z.ZodOptional<z.ZodArray<typeof component>> {
    return z.array(component).optional();
  },
});
const bom = z.discriminatedUnion("bomFormat", [
  z.object({
    bomFormat: z.literal("CycloneDX"),
    components: z.array(component),
  }),
  z.object({
    bomFormat: z.undefined().optional(),
    spdxVersion: z.string().regex(/^SPDX-2\.\d+$/u),
    packages: z.array(
      z.object({
        name: text,
        versionInfo: text.optional(),
        licenseConcluded: text.optional(),
        licenseDeclared: text.optional(),
      }),
    ),
  }),
]);
const policy = z.strictObject({ allow: z.array(text), deny: z.array(text) });

/** Complex expressions require explicit approval of the entire expression. Any denied constituent wins. */
export function evaluateLicenses(json: string, input: z.input<typeof policy>) {
  const { allow, deny } = policy.parse(input);
  const report = bom.parse(JSON.parse(json));
  const packages: { name: string; version?: string; licenses: string[] }[] = [];
  function add(item: z.output<typeof component>) {
    packages.push({
      name: item.name,
      version: item.version,
      licenses: (item.licenses ?? []).map(
        (entry) =>
          entry.expression ??
          entry.license.id ??
          entry.license.name ??
          "NOASSERTION",
      ),
    });
    item.components?.forEach(add);
  }
  if (report.bomFormat === "CycloneDX") report.components.forEach(add);
  else
    for (const pkg of report.packages) {
      const id =
        pkg.licenseConcluded === "NOASSERTION"
          ? pkg.licenseDeclared
          : (pkg.licenseConcluded ?? pkg.licenseDeclared);
      packages.push({
        name: pkg.name,
        version: pkg.versionInfo,
        licenses: id ? [id] : [],
      });
    }
  const violations = packages.flatMap((pkg) =>
    (pkg.licenses.length ? pkg.licenses : ["NOASSERTION"]).flatMap((id) => {
      const denied =
        deny.includes(id) ||
        id.split(/[()\s]+/u).some((token) => deny.includes(token));
      if (
        !denied &&
        id !== "NOASSERTION" &&
        id !== "NONE" &&
        allow.includes(id)
      )
        return [];
      return [
        {
          name: pkg.name,
          version: pkg.version,
          license: id,
          reason: denied ? "denied" : "unapproved",
        },
      ];
    }),
  );
  return { count: packages.length, violations, pass: violations.length === 0 };
}
