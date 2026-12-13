import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** @param {string} name */
export function settings(name) {
  if (!/^@[a-z0-9-]+\/[a-z0-9-]+$/u.test(name))
    throw new Error("Expected a scoped package");
  const slug = name.slice(1);
  return {
    slug,
    repository: { type: "git", url: "git+https://github.com/" + slug + ".git" },
    extends: ["local>" + slug],
    consumer: { extends: ["github>" + slug] },
    registry: name.split("/")[0] + ":registry=https://registry.npmjs.org",
  };
}

/** @param {string} yaml @param {string} slug */
export function checkUses(yaml, slug) {
  const workflow = parse(yaml);
  /** @param {unknown} node */
  function visit(node) {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "uses" && typeof value === "string") {
        const [owner, repo] = value.split("/");
        if (
          /^(?:noisegatemusicstudio|release[r]eady)$/iu.test(owner) ||
          (repo?.split("@")[0] === "code-governance" &&
            !value.startsWith(slug + "/"))
        )
          throw new Error("Stale workflow reference " + value);
      }
      visit(value);
    }
  }
  visit(workflow);
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const cfg = settings(pkg.name);
  const renovate = JSON.parse(readFileSync("renovate.json", "utf8"));
  const npmrc = readFileSync(".npmrc", "utf8");
  const registryLines = npmrc
    .split("\n")
    .filter((line) =>
      line.trim().startsWith(pkg.name.split("/")[0] + ":registry"),
    );
  if (
    JSON.stringify(pkg.repository) !== JSON.stringify(cfg.repository) ||
    JSON.stringify(renovate.extends) !== JSON.stringify(cfg.extends) ||
    registryLines.length !== 1 ||
    registryLines[0] !== cfg.registry
  )
    throw new Error("Repository, preset or registry drift");
  const preset = JSON.parse(readFileSync("default.json", "utf8"));
  if (!preset.description.includes(cfg.consumer.extends[0]))
    throw new Error("Stale preset example");
  for (const file of ["AGENTS.md", "copilot-instructions.md"]) {
    if (!readFileSync(join("templates", file), "utf8").includes(cfg.registry))
      throw new Error("Stale registry in " + file);
  }
  const generated = new Map([
    [
      "templates/renovate.json",
      JSON.stringify(cfg.consumer, null, 2).replace(
        /\[\s+("[^"]+")\s+\]/u,
        "[$1]",
      ) + "\n",
    ],
    ["templates/npmrc", cfg.registry + "\n"],
  ]);
  for (const [path, content] of generated) {
    if (process.argv.includes("--write")) writeFileSync(path, content);
    else if (readFileSync(path, "utf8") !== content)
      throw new Error("Regenerate " + path);
  }
  for (const dir of ["templates", "templates/workflows", ".github/workflows"]) {
    for (const file of readdirSync(dir).filter((name) =>
      /\.ya?ml$/u.test(name),
    ))
      checkUses(readFileSync(join(dir, file), "utf8"), cfg.slug);
  }
}
