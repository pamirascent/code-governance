// Test classification: unit
// Review status: Not Reviewed
// Evidence: synthetic
// Scope: the shape of the published buildproveship-rules skill (product index, dated decision lines); not whether the rules are right.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(
  new URL("../skills/buildproveship-rules/", import.meta.url),
);
const skill = readFileSync(`${dir}SKILL.md`, "utf8");
const productFiles = readdirSync(`${dir}references/products`).sort();
const ruleFiles = [
  "references/owner-rules.md",
  "references/design.md",
  ...productFiles.map((f) => `references/products/${f}`),
];

test("the product table lists every product file, and every link resolves", () => {
  const linked = [...skill.matchAll(/\]\((references\/[^)]+)\)/g)].map(
    (m) => m[1],
  );
  for (const file of ruleFiles)
    assert.ok(linked.includes(file), `${file} is not linked from SKILL.md`);
  for (const link of linked)
    assert.ok(ruleFiles.includes(link ?? ""), `${link} does not exist`);
});

test("every rule line is dated, so agents can tell which decision is newer", () => {
  for (const file of ruleFiles) {
    const text = readFileSync(`${dir}${file}`, "utf8");
    let section = "";
    let rules = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("## ")) section = line;
      if (!line.startsWith("- ") || section === "## Where things are") continue;
      assert.match(
        line,
        /^- 20\d\d-[01]\d-[0-3]\d: \S/,
        `${file}: undated rule "${line}"`,
      );
      rules += 1;
    }
    assert.ok(rules > 0, `${file} has no rules`);
  }
});

test("every product row names its Jira product label, and the owner rules list every label agents may set", () => {
  const owner = readFileSync(`${dir}references/owner-rules.md`, "utf8");
  const allowed = new Set(
    [...owner.matchAll(/`(product-[a-z-]+)`/g)].map((m) => m[1]),
  );
  assert.ok(
    allowed.has("product-platform"),
    "owner rules list no product labels",
  );
  const rows = skill
    .split("\n")
    .filter(
      (l) =>
        l.startsWith("| [") || /^\| [A-Z].*\]\(references\/products\//.test(l),
    );
  assert.ok(rows.length > 0, "no product rows found");
  for (const row of rows) {
    const labels = [...row.matchAll(/`(product-[a-z-]+)`/g)].map((m) => m[1]);
    assert.ok(labels.length > 0, `product row has no Jira label: ${row}`);
    for (const label of labels)
      assert.ok(allowed.has(label), `${label} is not in the owner rules' list`);
  }
});
