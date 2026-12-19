import { SaxesParser } from "saxes";
import { z } from "zod";
import type { CoverageContext, FileCoverage } from "./coverage-detail-types.js";
import { exclusionMatcher, toRepositoryPath } from "./measure-common.js";

export type AdditionalFormat = "lcov" | "cobertura" | "v8";
function requireValid(value: unknown): asserts value {
  if (!value) throw new Error("Invalid coverage data");
}
function count(value: string) {
  requireValid(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
  return Number(value);
}
function collector(limit: number) {
  const reports = new Map<string, FileCoverage>();
  let current: FileCoverage | undefined;
  function start(path: string) {
    requireValid(path && !current && !reports.has(path) && reports.size < 5000);
    current = {
      path,
      lines: { covered: 0, total: 0 },
      branches: { covered: 0, total: 0 },
      lineHits: {},
      branchHits: [],
    };
    reports.set(path, current);
  }
  function line(n: number, hits: number) {
    requireValid(
      current?.lineHits &&
        n > 0 &&
        --limit >= 0 &&
        !Object.hasOwn(current.lineHits, n),
    );
    current.lineHits[n] = hits;
    current.lines.total++;
    if (hits) current.lines.covered++;
  }
  function branch(n: number, hits: number) {
    requireValid(current?.branchHits && n > 0 && --limit >= 0);
    current.branchHits.push({ line: n, hits });
    current.branches.total++;
    if (hits) current.branches.covered++;
  }
  function end() {
    requireValid(
      current?.lineHits &&
        current.branchHits?.every((b) =>
          Object.hasOwn(current?.lineHits ?? {}, b.line),
        ),
    );
    current = undefined;
  }
  return {
    start,
    line,
    branch,
    end,
    totals: () => current,
    finish() {
      requireValid(!current && reports.size);
      return reports;
    },
  };
}
type Output = ReturnType<typeof collector>;

function lcov(text: string, out: Output) {
  const branches = new Set<string>();
  for (const record of text.split(/\r?\n/)) {
    if (!record || record.startsWith("TN:")) continue;
    if (record.startsWith("SF:")) {
      out.start(record.slice(3));
      branches.clear();
      continue;
    }
    if (record === "end_of_record") {
      out.end();
      continue;
    }
    const file = out.totals();
    requireValid(file);
    const colon = record.indexOf(":");
    const field = record.slice(0, colon);
    const data = record.slice(colon + 1);
    const parts = data.split(",");
    if (field === "DA") {
      requireValid(parts.length === 2 || parts.length === 3);
      out.line(count(parts[0]), count(parts[1]));
    } else if (field === "BRDA") {
      const id = parts.slice(0, 3).join(",");
      requireValid(
        parts.length === 4 && parts[1] && parts[2] && !branches.has(id),
      );
      branches.add(id);
      out.branch(count(parts[0]), parts[3] === "-" ? 0 : count(parts[3]));
    } else if (["LF", "LH", "BRF", "BRH"].includes(field)) {
      const ratio = field.startsWith("L") ? file.lines : file.branches;
      requireValid(
        count(data) === (field.endsWith("F") ? ratio.total : ratio.covered),
      );
    } else requireValid(/^(FN|FNDA|FNF|FNH|FNL|FNA|VER):/.test(record));
  }
}

const children = new Map<string, readonly string[]>([
  ["coverage", ["sources", "packages", "class"]],
  ["sources", ["source"]],
  ["packages", ["package"]],
  ["package", ["classes"]],
  ["classes", ["class"]],
  ["class", ["methods", "lines"]],
  ["methods", ["method"]],
  ["method", ["lines"]],
  ["lines", ["line"]],
  ["line", ["conditions"]],
  ["conditions", ["condition"]],
]);
function cobertura(text: string, out: Output) {
  let classLines = false;
  const stack: string[] = [];
  const parser = new SaxesParser();
  parser.on("doctype", () => {
    requireValid(false);
  });
  parser.on("opentag", ({ name, attributes: a }) => {
    const parent = stack.at(-1);
    if (parent === undefined) requireValid(name === "coverage");
    else requireValid(children.get(parent)?.includes(name));
    if (name === "class") {
      classLines = false;
      out.start(a.filename);
    }
    if (parent === "class" && name === "lines") {
      requireValid(!classLines);
      classLines = true;
    }
    if (name === "line" && parent === "lines" && stack.at(-2) === "class") {
      const line = count(a.number);
      out.line(line, count(a.hits));
      if (a.branch === "true" || Object.hasOwn(a, "condition-coverage")) {
        const match = /\((\d+)\/(\d+)\)$/.exec(a["condition-coverage"] ?? "");
        requireValid(match);
        const covered = count(match[1]),
          total = count(match[2]);
        requireValid(covered <= total);
        for (let i = 0; i < total; i++) out.branch(line, i < covered ? 1 : 0);
      }
    }
    stack.push(name);
  });
  parser.on("closetag", () => {
    if (stack.pop() === "class") {
      requireValid(classLines);
      out.end();
    }
  });
  parser.write(text).close();
}

const range = z.object({
  startOffset: z.int().nonnegative(),
  endOffset: z.int().positive(),
  count: z.int().nonnegative(),
});
const v8Report = z.object({
  result: z.array(
    z.object({
      url: z.string(),
      functions: z.array(z.object({ ranges: z.array(range).min(1) })).min(1),
    }),
  ),
});
/** V8 offsets are UTF-16 code units. Sweep nested ranges over nonblank
 * line starts. V8 block counters are not branch denominators. */
function v8(text: string, ctx: CoverageContext, out: Output) {
  const excluded = exclusionMatcher(ctx.exclusions ?? []);
  let remaining = 16 * 1024 * 1024;
  for (const script of v8Report.parse(JSON.parse(text)).result) {
    if (script.url.startsWith("node:")) continue;
    const key = script.url.startsWith("file:///")
      ? decodeURIComponent(script.url.slice(7))
      : script.url;
    const reported = toRepositoryPath(key, ctx.pathRoot);
    requireValid(reported);
    const path =
      ctx.renames && Object.hasOwn(ctx.renames, reported)
        ? ctx.renames[reported]
        : reported;
    if (excluded(path) || excluded(reported)) {
      out.start(key);
      out.end();
      continue;
    }
    requireValid(path && ctx.sources && Object.hasOwn(ctx.sources, path));
    const source = ctx.sources[path];
    requireValid(
      typeof source === "string" && (remaining -= source.length) >= 0,
    );
    out.start(key);
    const ranges = script.functions
      .flatMap((f) => f.ranges)
      .sort(
        (a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset,
      );
    requireValid(
      ranges[0].startOffset === 0 && ranges[0].endOffset === source.length,
    );
    const stack: typeof ranges = [];
    let index = 0;
    function advance(offset: number) {
      while (index < ranges.length && ranges[index].startOffset <= offset) {
        const next = ranges[index++];
        while (
          stack.length &&
          stack[stack.length - 1].endOffset <= next.startOffset
        )
          stack.pop();
        requireValid(
          next.startOffset < next.endOffset &&
            next.endOffset <= (stack.at(-1)?.endOffset ?? source.length),
        );
        stack.push(next);
      }
      while (stack.length && stack[stack.length - 1].endOffset <= offset)
        stack.pop();
    }
    let n = 0;
    for (const match of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
      n++;
      const first = match[0].search(/\S/);
      if (first < 0) continue;
      advance(match.index + first);
      const active = stack.at(-1);
      if (active) out.line(n, active.count);
    }
    advance(Infinity);
    out.end();
  }
}

export function additionalCoverage(
  text: string,
  format: AdditionalFormat,
  ctx: CoverageContext,
  limit: number,
) {
  const out = collector(limit);
  if (format === "lcov") lcov(text, out);
  else if (format === "cobertura") cobertura(text, out);
  else v8(text, ctx, out);
  return out.finish();
}
