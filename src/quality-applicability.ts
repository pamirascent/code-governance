import type { EngineId } from "./quality-scan.js";
import { osvArtefactKind } from "./osv-artefacts.js";
import {
  isDockerfile,
  isMarkdownFile,
  isTerraformFile,
  isYamlFile,
} from "./lint-adapters.js";
import { isJavaFile } from "./java-adapters.js";
import { isPrettierFile } from "./prettier-adapter.js";
const eslintExtension = /\.(?:[cm]?[jt]s)$/;
const semgrepExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const pythonExtension = /\.pyi?$/;
const kotlinExtension = /\.kts?$/;
const shellFile = /\.(?:sh|bash|ksh)$/;
const workflowFile = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/;
const iacFile =
  /(?:\.(?:tf|tfvars|tf\.json|ya?ml|json|toml)|(?:^|\/)(?:Dockerfile|Containerfile)(?:\.[A-Za-z0-9_-]+)?)$/;
export interface Applicability {
  applicable: boolean;
  reason?: string;
}
/** Which engines have anything to look at in a list of committed paths. */
export function detectApplicability(
  paths: readonly string[],
): Record<EngineId, Applicability> {
  const some = (test: (path: string) => boolean): boolean => paths.some(test);
  const yes: Applicability = { applicable: true };
  const no = (reason: string): Applicability => ({ applicable: false, reason });
  return {
    eslint: some((p) => eslintExtension.test(p))
      ? yes
      : no("no JavaScript or TypeScript files"),
    prettier: some(isPrettierFile)
      ? yes
      : no("no JS, TS, JSON, YAML, Markdown or CSS files"),
    gitleaks: yes,
    jscpd: yes,
    osv: some((p) => osvArtefactKind(p) !== undefined)
      ? yes
      : no("no supported lockfile or SBOM"),
    trivy: some((p) => iacFile.test(p))
      ? yes
      : no("no IaC or configuration files"),
    semgrep: some((p) => semgrepExtension.test(p))
      ? yes
      : no("no JavaScript or TypeScript files"),
    ruff: some((p) => pythonExtension.test(p)) ? yes : no("no Python files"),
    mypy: some((p) => pythonExtension.test(p)) ? yes : no("no Python files"),
    pmd: some((p) => isJavaFile(p)) ? yes : no("no Java files"),
    checkstyle: some((p) => isJavaFile(p)) ? yes : no("no Java files"),
    spotbugs: some((p) => isJavaFile(p)) ? yes : no("no Java files"),
    detekt: some((p) => kotlinExtension.test(p)) ? yes : no("no Kotlin files"),
    ktlint: some((p) => kotlinExtension.test(p)) ? yes : no("no Kotlin files"),
    swiftlint: some((p) => p.endsWith(".swift")) ? yes : no("no Swift files"),
    "swiftlint-analyze": some((p) => p.endsWith(".swift"))
      ? yes
      : no("no Swift files"),
    shellcheck: some((p) => shellFile.test(p)) ? yes : no("no shell scripts"),
    shfmt: some((p) => shellFile.test(p)) ? yes : no("no shell scripts"),
    actionlint: some((p) => workflowFile.test(p))
      ? yes
      : no("no GitHub Actions workflows"),
    zizmor: some((p) => workflowFile.test(p))
      ? yes
      : no("no GitHub Actions workflows"),
    hadolint: some(isDockerfile) ? yes : no("no Dockerfile or Containerfile"),
    tflint: some(isTerraformFile) ? yes : no("no Terraform (.tf) files"),
    yamllint: some(isYamlFile) ? yes : no("no YAML files"),
    markdownlint: some(isMarkdownFile) ? yes : no("no Markdown files"),
  };
}
