import { ruffRulesetVersion } from "./ruff-adapter.js";
import { immutableMetadata } from "./scan-metadata.js";
import {
  osvPin,
  trivyPin,
  swiftlintPin,
  swiftlintAnalyzePin,
  markdownlintPin,
  semgrepPin,
  ruffPin,
  mypyPin,
  externalPins,
  lintPins,
  detektPin,
  ktlintPin,
  pmdPin,
  checkstylePin,
  spotbugsPin,
} from "./scanner-pins.js";
import { approvedVersions } from "./eslint-adapter.js";

export const legalDenial = "BPSCQ-14-legal-approval-required";
export const sastBundle = immutableMetadata({
  engine: semgrepPin,
  version: "2026.11.1",
  directory: "rules/semgrep",
  sha256: "19ace218f48a4f870645c48948b9784eb6cebeea14f2e5bfab0760229ac9516b",
  languages: ["javascript", "typescript"],
  depth: "single-file",
  ruleLicense: "first-party",
  obligations: "Retain proprietary notices. No redistribution.",
  customerApproval: null as string | null,
});
export const pythonProfile = immutableMetadata({
  name: "BuildProveShip Python",
  ruff: ruffPin,
  mypy: { ...mypyPin, strict: true },
  vulture: {
    minConfidence: 80,
    exclude: [".venv", "tests"],
    mode: "import-only",
  },
});
const pins = immutableMetadata({
  eslint: { version: approvedVersions.eslint, license: "MIT" },
  ruff: ruffPin,
  mypy: mypyPin,
  detekt: detektPin,
  ktlint: ktlintPin,
  pmd: pmdPin,
  checkstyle: checkstylePin,
  spotbugs: spotbugsPin,
  shellcheck: lintPins.shellcheck,
  gitleaks: externalPins.gitleaks,
  jscpd: externalPins.jscpd,
  semgrep: semgrepPin,
});
export type ReportEngine = keyof typeof pins | "vulture";
export type Audience = "customer" | "internal";
const permissive = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSD-style (PMD license)",
  "ISC",
]);
export function admittedVersion(
  engine: ReportEngine,
  audience: Audience,
  version?: string,
) {
  if (
    engine === "vulture" &&
    audience === "internal" &&
    version &&
    /^\d+\.\d+(?:\.\d+)?$/.test(version)
  )
    return version;
  if (engine === "vulture" || !Object.hasOwn(pins, engine))
    throw new Error(legalDenial);
  const pin = pins[engine];
  if (audience !== "internal" && !customerEngineAllowed(engine))
    throw new Error(legalDenial);
  if (version !== undefined && version !== pin.version)
    throw new Error("Engine version mismatch");
  return pin.version;
}

/** Customer imports must name a reviewed rule profile independently of the engine. */
export const customerRules = immutableMetadata({
  eslint: `typescript-eslint-${approvedVersions.typescriptEslint}`,
  ruff: ruffRulesetVersion,
  gitleaks: `default-${externalPins.gitleaks.version}`,
  mypy: "strict",
  pmd: `pmd-quickstart-${pmdPin.version}`,
  ktlint: `ktlint-official-standard-${ktlintPin.version}`,
  detekt: `detekt-default-ruleset-${detektPin.version}`,
  semgrep: sastBundle.version,
});

/** Closed list for the full CLI, including the existing operational linters. */
const workflowLicenses = new Map<string, string>([
  ...Object.entries(pins).map(([id, pin]): [string, string] => [
    id,
    pin.license,
  ]),
  ...Object.entries(lintPins).map(([id, pin]): [string, string] => [
    id,
    pin.license,
  ]),
  ["ast-grep", "MIT"],
  ["prettier", "MIT"],
  ["osv", osvPin.license],
  ["trivy", trivyPin.license],
  ["swiftlint", swiftlintPin.license],
  ["swiftlint-analyze", swiftlintAnalyzePin.license],
  ["markdownlint", markdownlintPin.license],
]);
export function customerEngineAllowed(id: string) {
  return id === "semgrep"
    ? Boolean(sastBundle.customerApproval)
    : permissive.has(workflowLicenses.get(id) ?? "");
}
