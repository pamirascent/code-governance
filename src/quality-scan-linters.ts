import { dirname, join } from "node:path";
import type { AdapterEnvelope } from "./adapter-envelope.js";
import { snapshotBounds } from "./committed-snapshot.js";
import {
  hadolintAdapter,
  isDockerfile,
  isMarkdownFile,
  isTerraformFile,
  isYamlFile,
  markdownlintAdapter,
  markdownlintSupportFiles,
  tflintAdapter,
  yamllintAdapter,
} from "./lint-adapters.js";
import {
  type LintEngineId,
  lintAdapter,
  lintEngines,
  pinnedVersionOutput,
  planBatches,
} from "./lint-engines.js";
import { lookup } from "./lookup.js";
import { osvArtefactKind, runOsvScan } from "./osv-adapter.js";
import type { EngineGuard, RunOptions } from "./quality-scan-engines-types.js";
import { readBoundedFiles } from "./quality-scan-files.js";
import {
  execVersionOutput,
  executableMatches,
  lintVersionOutput,
  trivyVersionOutput,
} from "./quality-scan-install.js";
import {
  applyOmitted,
  failed,
  fromEnvelope,
  mergeEnvelopes,
  skipped,
} from "./quality-scan-results.js";
import type { EngineResult } from "./quality-scan.js";
import { runAdapter } from "./scanner-adapter.js";
import {
  hadolintPin,
  lintPins,
  markdownlintPin,
  osvPin,
  tflintPin,
  trivyPin,
  yamllintPin,
} from "./scanner-pins.js";
import { isIacCandidate, isIacContent, runTrivyScan } from "./trivy-adapter.js";

const maxLockfiles = 20;

async function runTrivyEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const executable = options.tools.trivy;
  if (
    !executable ||
    !(await executableMatches(executable, trivyPin.sha256, false))
  )
    return failed(
      "trivy",
      options.installErrors.trivy ?? "trivy missing or sha256 mismatch",
    );
  const { files, omitted, causes, largestOversizedBytes } =
    await readBoundedFiles(options.repo, paths, isIacCandidate, {
      bytes: snapshotBounds.sourceFileBytes,
      isInput: isIacContent,
    });
  const result = await runTrivyScan(
    {
      executable,
      versionOutput: await trivyVersionOutput(executable),
      mode: "online",
    },
    { scope: options.scope, target: { kind: "iac", files } },
  );
  return applyOmitted(
    fromEnvelope("trivy", result.envelope),
    omitted,
    causes,
    largestOversizedBytes,
  );
}

async function runHadolintEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const executable = options.tools.hadolint;
  if (!executable || !(await executableMatches(executable, hadolintPin.sha256)))
    return failed(
      "hadolint",
      options.installErrors.hadolint ?? "hadolint missing or sha256 mismatch",
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    isDockerfile,
  );
  const versionOutput = await lintVersionOutput(
    executable,
    hadolintPin.version,
  );
  const names = Object.keys(files);
  const envelopes: AdapterEnvelope[] = [];
  for (let i = 0; i < names.length; i += 30) {
    const chunk = names.slice(i, i + 30);
    const adapter = hadolintAdapter({
      executable,
      versionOutput,
      files: new Set(chunk),
    });
    envelopes.push(
      await runAdapter(adapter, {
        scope: options.scope,
        files: Object.fromEntries(chunk.map((n) => [n, files[n] ?? ""])),
        args: chunk,
      }),
    );
  }
  if (!envelopes.length)
    return skipped("hadolint", "not-applicable", "no readable Dockerfile");
  return applyOmitted(
    fromEnvelope("hadolint", mergeEnvelopes(envelopes)),
    omitted,
    causes,
  );
}

async function runOsvEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const mode = options.osvMode ?? "online";
  if (mode === "off") return skipped("osv", "not-selected", "osv-mode is off");
  if (mode === "offline")
    return skipped(
      "osv",
      "unavailable",
      `osv-mode is offline, but the offline-only adapter needs a caller-supplied advisory database and none is provisioned (OSV data redistribution is deferred in docs/scanner-licensing.md); osv-scanner ${osvPin.version} not run`,
    );
  const executable = options.tools.osv;
  if (!executable || !(await executableMatches(executable, osvPin.sha256)))
    return failed(
      "osv",
      options.installErrors.osv ?? "osv-scanner missing or sha256 mismatch",
    );
  const lockfiles = paths.filter((p) => osvArtefactKind(p) !== undefined);
  if (!lockfiles.length)
    return skipped("osv", "unavailable", "no lockfile the OSV adapter accepts");
  const versionOutput = await execVersionOutput(executable, ["--version"]);
  const envelopes: AdapterEnvelope[] = [];
  let omitted = Math.max(0, lockfiles.length - maxLockfiles);
  let disclosure = "";
  for (const lockfile of lockfiles.slice(0, maxLockfiles)) {
    const { files, omitted: skippedFiles } = await readBoundedFiles(
      options.repo,
      [lockfile],
      () => true,
    );
    omitted += skippedFiles;
    const content = lookup(files, lockfile);
    if (content === undefined) continue;
    const scan = await runOsvScan(
      { executable, versionOutput, mode: "online" },
      {
        scope: options.scope,
        artefactPath: lockfile,
        artefactContent: content,
      },
    );
    envelopes.push(scan.envelope);
    if (scan.envelope.status !== "skipped")
      disclosure = `online mode: ${scan.disclosure.transmitted}`;
  }
  if (!envelopes.length)
    return failed("osv", "no lockfile could be read within adapter limits");
  const result = applyOmitted(
    fromEnvelope("osv", mergeEnvelopes(envelopes)),
    omitted,
  );
  return disclosure ? { ...result, disclosure } : result;
}

async function runLintEngine(
  id: LintEngineId,
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const spec = lintEngines[id];
  const executable = options.tools[id];
  if (
    !executable ||
    !(await executableMatches(executable, lintPins[id].sha256))
  )
    return failed(
      id,
      options.installErrors[id] ?? `${id} missing or sha256 mismatch`,
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    spec.matches,
  );
  const { batches, unusable } = planBatches(Object.keys(files));
  const versionOutput = await pinnedVersionOutput(
    executable,
    spec.versionArgs,
    lintPins[id].version,
  );
  const envelopes: AdapterEnvelope[] = [];
  for (const batch of batches)
    envelopes.push(
      await runAdapter(lintAdapter(spec, executable, versionOutput, batch), {
        scope: options.scope,
        files: Object.fromEntries(batch.map((p) => [p, files[p] ?? ""])),
        args: batch,
      }),
    );
  if (!envelopes.length && !unusable.length && !omitted)
    return failed(id, "no files to scan");
  const base = envelopes.length
    ? fromEnvelope(id, mergeEnvelopes(envelopes))
    : failed(id, "no file could be passed to the engine");
  return applyOmitted(base, omitted + unusable.length, causes);
}

/** Run IaC, dependency, Dockerfile, Terraform, YAML, Markdown, and shell/workflow linters. */
export async function runOpsLintEngines(
  guard: EngineGuard,
  options: RunOptions,
  paths: readonly string[],
): Promise<void> {
  await guard("trivy", () => runTrivyEngine(options, paths));
  await guard("hadolint", () => runHadolintEngine(options, paths));
  await guard("tflint", async () => {
    const executable = options.tools.tflint;
    if (!executable || !(await executableMatches(executable, tflintPin.sha256)))
      return failed(
        "tflint",
        options.installErrors.tflint ?? "tflint missing or sha256 mismatch",
      );
    const { files, omitted, causes } = await readBoundedFiles(
      options.repo,
      paths,
      isTerraformFile,
    );
    const adapter = tflintAdapter({
      executable,
      versionOutput: await lintVersionOutput(executable, tflintPin.version),
      files: new Set(Object.keys(files)),
    });
    return applyOmitted(
      fromEnvelope(
        "tflint",
        await runAdapter(adapter, { scope: options.scope, files, args: [] }),
      ),
      omitted,
      causes,
    );
  });
  await guard("yamllint", async () => {
    const executable = options.tools.yamllint;
    if (!executable)
      return failed(
        "yamllint",
        options.installErrors.yamllint ?? "yamllint is not installed",
      );
    const { files, omitted, causes } = await readBoundedFiles(
      options.repo,
      paths,
      isYamlFile,
    );
    const adapter = yamllintAdapter({
      executable,
      versionOutput: await lintVersionOutput(executable, yamllintPin.version),
      files: new Set(Object.keys(files)),
    });
    return applyOmitted(
      fromEnvelope(
        "yamllint",
        await runAdapter(adapter, { scope: options.scope, files, args: [] }),
      ),
      omitted,
      causes,
    );
  });
  await guard("markdownlint", async () => {
    const script = options.tools.markdownlint;
    if (
      !script ||
      !(await executableMatches(script, markdownlintPin.sha256, false))
    )
      return failed(
        "markdownlint",
        options.installErrors.markdownlint ??
          "markdownlint-cli2 missing or sha256 mismatch",
      );
    const { files, omitted, causes } = await readBoundedFiles(
      options.repo,
      paths,
      isMarkdownFile,
    );
    const adapter = markdownlintAdapter({
      node: process.execPath,
      script,
      packageJson: join(dirname(script), "package.json"),
      files: new Set(Object.keys(files)),
    });
    return applyOmitted(
      fromEnvelope(
        "markdownlint",
        await runAdapter(adapter, {
          scope: options.scope,
          files: { ...files, ...markdownlintSupportFiles },
          args: [],
        }),
      ),
      omitted,
      causes,
    );
  });
  await guard("osv", () => runOsvEngine(options, paths));
  for (const id of Object.keys(lintEngines) as LintEngineId[])
    await guard(id, () => runLintEngine(id, options, paths));
}
