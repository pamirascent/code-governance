import { execFileSync } from "node:child_process";
import { matches, sourceGlob, testGlobs } from "./shared.js";

/** @param {string} path */
function logic(path) {
  return (
    matches(path, sourceGlob) &&
    !matches(path, testGlobs) &&
    !path.endsWith(".py") &&
    !path.endsWith(".d.ts")
  );
}
/** @param {{sha:string,paths:string[]}[]} commits @param {string} body */
export function proofErrors(commits, body) {
  const first = commits.findIndex((c) => c.paths.some(logic));
  if (first < 0) return [];
  const sha = /^Red run: ([a-f0-9]{40}) [^\s].*$/m.exec(body)?.[1];
  const red = commits.slice(0, first).find((c) => c.sha === sha);
  if (!red?.paths.some((p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p)))
    return [
      "Name a prior test commit in the PR: Red run: <full SHA> <failing command>",
    ];
  return [];
}

/** @param {string} root @param {string} base @param {string} body @param {string} [head] */
export function history(root, base, body, head = "HEAD") {
  if (!/^[a-f0-9]{40}$/.test(base)) throw new Error("Expected the PR base SHA");
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  if (
    head !== "HEAD" &&
    (!/^[a-f0-9]{40}$/.test(head) ||
      !git("rev-list", "-1", "--parents", "HEAD")
        .trim()
        .split(" ")
        .includes(head))
  )
    throw new Error("PR head must match checkout or merge parent");
  const ancestor = git("merge-base", base, head).trim();
  /** @param {string} from @param {string} to */
  const paths = (from, to) =>
    git(
      "diff",
      "--no-renames",
      "--diff-filter=AM",
      "--name-only",
      "-z",
      from,
      to,
      "--",
    )
      .split("\0")
      .filter(Boolean);
  const changed = new Set(paths(ancestor, head));
  const commits = git(
    "rev-list",
    "--reverse",
    "--first-parent",
    base + ".." + head,
  )
    .split("\n")
    .filter(Boolean)
    .map((sha) => ({
      sha,
      paths: paths(sha + "^", sha).filter((p) => changed.has(p)),
    }));
  const errors = proofErrors(commits, body);
  if (
    [...changed].some(logic) &&
    ![...changed].some((p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p))
  )
    errors.push("Ship a changed test with the logic.");
  return { changed, errors };
}
