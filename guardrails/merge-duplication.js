// The caller supplies identities from a trusted GitHub PR snapshot and runs this
// installed checker outside the PR tree. The resulting verdict belongs to mergeSha.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, runJscpd } from "./index.js";

/** @param {string[]} args */
export function checkMergeDuplication(args) {
  const [remote, number, base, head, merge] = args;
  if (
    args.length !== 5 ||
    !remote ||
    !(remote.startsWith("https://github.com/") || remote.startsWith("/")) ||
    !number ||
    !/^[1-9]\d*$/.test(number) ||
    ![base, head, merge].every((sha) => sha && /^[0-9a-f]{40}$/.test(sha)) ||
    !base ||
    !head ||
    !merge
  )
    throw new Error(
      "Expected trusted repository URL or local path, PR number, base SHA, head SHA and merge SHA",
    );

  const scratch = mkdtempSync(join(tmpdir(), "bps-merge-"));
  const tree = join(scratch, "tree");
  const refs = [
    "refs/heads/main",
    `refs/pull/${number}/head`,
    `refs/pull/${number}/merge`,
  ];
  const expected = [base, head, merge];
  /** @param {string[]} argv */
  const git = (...argv) =>
    execFileSync("git", argv, {
      cwd: tree,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  function verifyRemote() {
    const rows = git("ls-remote", "--refs", "--exit-code", remote, ...refs)
      .trim()
      .split("\n")
      .map((line) => line.split("\t"));
    if (
      refs.some(
        (ref, i) =>
          !rows.some(([sha, name]) => name === ref && sha === expected[i]),
      )
    ) {
      throw new Error("Missing or stale GitHub merge ref, base or PR head");
    }
  }
  try {
    mkdirSync(tree);
    git("init", "--quiet");
    verifyRemote();
    git(
      "fetch",
      "--quiet",
      "--no-tags",
      "--depth=2",
      remote,
      refs[2] + ":refs/bps/result",
    );
    if (
      git("rev-parse", "refs/bps/result").trim() !== merge ||
      git("show", "-s", "--format=%P", merge).trim() !== base + " " + head
    ) {
      throw new Error(
        "GitHub merge result does not match the requested parents",
      );
    }
    // Refuse links and external scan configuration before materializing the tree.
    const entries = git("ls-tree", "-rz", merge).split("\0");
    if (
      entries.some(
        (entry) =>
          /^(120000|160000) /.test(entry) ||
          /(?:\t|\/)(?:\.gitattributes|\.ignore|\.jscpd\.json)$/i.test(entry),
      )
    ) {
      throw new Error(
        "Merge tree contains an unsupported link, submodule, Git attributes, ignore file or jscpd configuration",
      );
    }
    // Compare whole blobs at the same path. Even an edit between two unchanged
    // suppression markers can hide new code. A rename counts as a new path.
    const changed = new Set(
      git("diff", "--no-renames", "--name-only", "-z", base, merge)
        .split("\0")
        .filter(Boolean),
    );
    const markers = spawnSync(
      "git",
      ["grep", "--text", "-ilzF", "jscpd:ignore", merge, "--"],
      {
        cwd: tree,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (markers.error || (markers.status !== 0 && markers.status !== 1)) {
      throw new Error("Could not verify inline suppression policy");
    }
    if (
      markers.stdout
        .split("\0")
        .some((entry) => changed.has(entry.slice(merge.length + 1)))
    ) {
      throw new Error("Changed file contains a jscpd inline suppression");
    }
    const configFile = "buildproveship-guardrails.json";
    writeFileSync(
      join(scratch, configFile),
      git("show", base + ":" + configFile),
    );
    const config = loadConfig(scratch);
    git("read-tree", "--reset", "-u", merge);
    if (!runJscpd(tree, config, { mergeTree: true, env: { TMPDIR: scratch } }))
      return 1;
    verifyRemote();
    console.log(`jscpd passed for merge ${merge} (base ${base}, head ${head})`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
