import {
  validFiles,
  type AdapterRequest,
  runAdapter,
  adapterLimits,
} from "./scanner-adapter.js";
import { runEslintScan } from "./eslint-adapter.js";
import { runRuffScan } from "./ruff-adapter.js";
import { jscpdAdapter } from "./duplication.js";
import { admittedVersion, legalDenial } from "./scanner-policy.js";
import type { StreamResult } from "./scanner-pages.js";
import { isValidScope } from "./adapter-envelope.js";
export { importScannerReport, type ReportInput } from "./scanner-reports.js";
export {
  customerRules,
  sastBundle,
  pythonProfile,
  legalDenial,
} from "./scanner-policy.js";
export type { StreamResult };
type Plan =
  { engine: "eslint" } | { engine: "ruff" | "jscpd"; executable: string };

/** Same closed execution plan for a local checkout and customer CI. No
 * argument/environment forwarding, installation, or customer plugins. */
export async function runApprovedScanners(
  request: Omit<AdapterRequest, "args">,
  plan: readonly Plan[],
) {
  const timeoutMs = request.timeoutMs ?? 30000;
  const files = { ...request.files };
  const scope = { ...request.scope };
  if (
    !isValidScope(scope) ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > adapterLimits.timeoutMs ||
    !validFiles(files) ||
    !plan.length ||
    new Set(plan.map((p) => p.engine)).size !== plan.length
  )
    throw new TypeError("Invalid scan plan");
  const steps = plan.map(({ ...p }) => {
    admittedVersion(p.engine, "customer");
    if (!["eslint", "ruff", "jscpd"].includes(p.engine))
      throw new Error(legalDenial);
    return p;
  });
  const results: StreamResult[] = [];
  const common = { scope, timeoutMs, signal: request.signal };
  for (const step of steps) {
    if (step.engine === "eslint")
      results.push((await runEslintScan({ ...common, files })).envelope);
    else if (step.engine === "ruff") {
      const python = Object.fromEntries(
        Object.entries(files).filter(([path]) => /\.pyi?$/.test(path)),
      );
      if (!Object.keys(python).length) throw new Error("No Python inputs");
      results.push(
        await runRuffScan({
          ...common,
          files: python,
          executable: step.executable,
        }),
      );
    } else
      results.push(
        await runAdapter(jscpdAdapter(step.executable), { ...common, files }),
      );
  }
  return results;
}
