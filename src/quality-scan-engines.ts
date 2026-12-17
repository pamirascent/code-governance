import { attachPages } from "./scanner-pages.js";
import type { EnvelopeScope } from "./adapter-envelope.js";
import { runEslintScan } from "./eslint-adapter.js";
import { resolveTsconfigChain } from "./eslint-tsconfig.js";
import {
  isJavaFile,
  pmdVersionOutput,
  runCheckstyleScan,
  runPmdScan,
} from "./java-adapters.js";
import {
  createDetektAdapter,
  createKtlintAdapter,
  javaSkipReason,
  kotlinFile,
  runKotlinScan,
} from "./kotlin-adapter.js";
import { isPrettierInput, runPrettierScan } from "./prettier-adapter.js";
import {
  baseName,
  projectEslintConfig,
  readBoundedFiles,
} from "./quality-scan-files.js";
import {
  type InstallableEngine,
  executableMatches,
  jarVersionOutput,
} from "./quality-scan-install.js";
import { runOpsLintEngines } from "./quality-scan-linters.js";
import {
  applyOmitted,
  failed,
  fromEnvelope,
  skipped,
  withParseFailures,
  withPrettierNotes,
  withTypeInfoNotes,
} from "./quality-scan-results.js";
import type { EngineId, EngineResult, OsvMode } from "./quality-scan.js";
import { runRuffScan } from "./ruff-adapter.js";
import {
  detektPin,
  ktlintPin,
  mypyPin,
  pmdPin,
  spotbugsPin,
  swiftlintAnalyzePin,
  swiftlintPin,
} from "./scanner-pins.js";
import {
  runSwiftlintScan,
  swiftConfigPath,
  swiftFile,
  swiftWorkspace,
  swiftlintUnrunnableReason,
} from "./swift-adapter.js";
import { treeMatches } from "./tree-install.js";

export interface RunOptions {
  audience?: "internal" | "customer";
  repo: string;
  scope: EnvelopeScope;
  selected: readonly EngineId[];
  /** Absolute path of each installed engine binary, if installation worked. */
  tools: Partial<
    Record<
      InstallableEngine | "semgrep" | "yamllint" | "markdownlint" | "java",
      string
    >
  >;
  /** Install failure reasons, so a missing engine is reported as failed. */
  installErrors: Partial<Record<EngineId, string>>;
  gitExecutable: string;
  rulesDirectory: string;
  /** `online` (default) sends package metadata to the OSV API; see the summary. */
  osvMode?: OsvMode;
  /** Opt-in repo-relative tsconfig for type-aware ESLint. */
  eslintTsconfig?: string;
}

export type EngineGuard = (
  engine: EngineId,
  run: () => Promise<EngineResult>,
) => Promise<void>;

async function runEslintEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    (p) =>
      /\.(?:[cm]?[jt]s|[jt]sx)$/.test(p) &&
      !projectEslintConfig.test(baseName(p)),
  );
  let typed: Parameters<typeof runEslintScan>[1];
  if (options.eslintTsconfig !== undefined) {
    const chain = await resolveTsconfigChain(
      options.eslintTsconfig,
      new Set(paths),
      async (p) =>
        (await readBoundedFiles(options.repo, [p], () => true)).files[p],
    );
    if (!chain.ok)
      return failed("eslint", `tsconfig-rejected: ${chain.detail}`);
    typed = { tsconfig: chain.path, files: chain.files };
  }
  const { envelope, report } = await runEslintScan(
    { scope: options.scope, files },
    typed,
  );
  return applyOmitted(
    withTypeInfoNotes(
      withParseFailures(fromEnvelope("eslint", envelope), report),
      report,
    ),
    omitted,
    causes,
  );
}

async function runPrettierEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const { files, omitted, causes, largestOversizedBytes } =
    await readBoundedFiles(options.repo, paths, isPrettierInput);
  let scanned: Awaited<ReturnType<typeof runPrettierScan>>;
  try {
    scanned = await runPrettierScan({ scope: options.scope, files });
  } catch {
    return failed("prettier", "installed Prettier is not the approved version");
  }
  return applyOmitted(
    withPrettierNotes(
      fromEnvelope("prettier", scanned.envelope),
      scanned.report,
    ),
    omitted,
    causes,
    largestOversizedBytes,
  );
}

async function runRuffEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const executable = options.tools.ruff;
  if (!executable)
    return failed(
      "ruff",
      options.installErrors.ruff ?? "ruff is not installed",
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    (p) => /\.pyi?$/.test(p),
  );
  const result = await runRuffScan({
    executable,
    scope: options.scope,
    files,
  });
  const base = fromEnvelope(
    "ruff",
    "pages" in result ? result.pages[0] : result,
  );
  if ("pages" in result)
    base.findings = result.pages.flatMap((page) => page.findings);
  const engine = applyOmitted(base, omitted, causes);
  return attachPages(engine, result, files);
}

async function runJavaEngine(
  id: "pmd" | "checkstyle",
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const java = options.tools.java;
  if (id === "pmd") {
    const pmdDirectory = options.tools.pmd;
    if (
      !java ||
      !pmdDirectory ||
      !(await treeMatches(pmdDirectory, pmdPin.treeSha256))
    )
      return failed(
        "pmd",
        options.installErrors.pmd ??
          "pmd or java missing, or pmd tree sha256 mismatch",
      );
    const versionOutput = await pmdVersionOutput(java, pmdDirectory);
    const { files, omitted, causes } = await readBoundedFiles(
      options.repo,
      paths,
      isJavaFile,
    );
    return applyOmitted(
      fromEnvelope(
        "pmd",
        await runPmdScan({
          java,
          pmdDirectory,
          versionOutput,
          scope: options.scope,
          files,
        }),
      ),
      omitted,
      causes,
    );
  }
  const jar = options.tools.checkstyle;
  if (!java || !jar)
    return failed(
      "checkstyle",
      options.installErrors.checkstyle ?? "checkstyle or java missing",
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    isJavaFile,
  );
  return applyOmitted(
    fromEnvelope(
      "checkstyle",
      await runCheckstyleScan({ java, jar, scope: options.scope, files }),
    ),
    omitted,
    causes,
  );
}

async function runKotlinEngine(
  id: "detekt" | "ktlint",
  pin: typeof detektPin | typeof ktlintPin,
  createAdapter: typeof createDetektAdapter,
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const java = options.tools.java;
  if (!java)
    return {
      ...skipped(id, "unavailable", javaSkipReason),
      version: pin.version,
    };
  const executable = options.tools[id];
  if (!executable || !(await executableMatches(executable, pin.sha256)))
    return failed(
      id,
      options.installErrors[id] ?? `${id} missing or sha256 mismatch`,
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    (p) => kotlinFile.test(p),
  );
  const adapter = createAdapter(
    java,
    executable,
    await jarVersionOutput(java, executable, pin.version),
  );
  const result = await runKotlinScan({
    adapter,
    scope: options.scope,
    files,
  });
  return applyOmitted(fromEnvelope(id, result), omitted, causes);
}

async function runSwiftlintEngine(
  options: RunOptions,
  paths: readonly string[],
): Promise<EngineResult> {
  const executable = options.tools.swiftlint;
  if (
    !executable ||
    !(await executableMatches(executable, swiftlintPin.sha256))
  )
    return failed(
      "swiftlint",
      options.installErrors.swiftlint ?? "swiftlint missing or sha256 mismatch",
    );
  const { files, omitted, causes } = await readBoundedFiles(
    options.repo,
    paths,
    (p) => swiftFile.test(p),
  );
  const config = await readBoundedFiles(
    options.repo,
    paths,
    (p) => p === swiftConfigPath,
  );
  const workspace = swiftWorkspace(
    files,
    config.omitted ? undefined : config.files[swiftConfigPath],
  );
  const configProblem =
    workspace.configRejected ??
    (config.omitted ? "unreadable or over the input limits" : undefined);
  const result = await runSwiftlintScan({
    executable,
    scope: options.scope,
    files: workspace.files,
  });
  const base = fromEnvelope("swiftlint", result);
  const unrunnable =
    base.status === "failed" && result.reason === "engine-version-mismatch"
      ? { ...base, reason: swiftlintUnrunnableReason }
      : base;
  const counted = applyOmitted(unrunnable, omitted, causes);
  return configProblem !== undefined && counted.status === "completed"
    ? {
        ...counted,
        status: "incomplete",
        reason: `repository ${swiftConfigPath} was not used (${configProblem}); the bundled default configuration ran instead`,
      }
    : counted;
}

/** Run the standard non-Semgrep engines using `guard`. */
export async function runCoreEngines(
  execute: EngineGuard,
  options: RunOptions,
  paths: readonly string[],
): Promise<void> {
  const jobs: (() => Promise<void>)[] = [];
  const guard: EngineGuard = (id, run) => {
    jobs.push(() => execute(id, run));
    return Promise.resolve();
  };
  await guard("eslint", () => runEslintEngine(options, paths));
  await guard("prettier", () => runPrettierEngine(options, paths));
  await guard("ruff", () => runRuffEngine(options, paths));
  await guard("pmd", () => runJavaEngine("pmd", options, paths));
  await guard("checkstyle", () => runJavaEngine("checkstyle", options, paths));
  await guard("spotbugs", () =>
    Promise.resolve({
      ...skipped("spotbugs", "unavailable", spotbugsPin.skipReason),
      version: spotbugsPin.version,
    }),
  );
  await guard("detekt", () =>
    runKotlinEngine("detekt", detektPin, createDetektAdapter, options, paths),
  );
  await guard("ktlint", () =>
    runKotlinEngine("ktlint", ktlintPin, createKtlintAdapter, options, paths),
  );
  await guard("swiftlint", () => runSwiftlintEngine(options, paths));
  await guard("swiftlint-analyze", () =>
    Promise.resolve({
      ...skipped(
        "swiftlint-analyze",
        "unavailable",
        swiftlintAnalyzePin.skipReason,
      ),
      version: swiftlintAnalyzePin.version,
    }),
  );
  await guard("mypy", () =>
    Promise.resolve({
      ...skipped("mypy", "unavailable", mypyPin.skipReason),
      version: mypyPin.version,
    }),
  );
  await runOpsLintEngines(guard, options, paths);
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job();
  };
  await Promise.all([worker(), worker()]);
}
