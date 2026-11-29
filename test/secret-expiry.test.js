// Classification: unit; synthetic registry and fixed clock; Not Reviewed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dueSecrets, report } from "../scripts/check-secret-expiry.js";

const registry = {
  warnDays: 21,
  secrets: [
    {
      name: "FRESH",
      where: "r",
      source: "s",
      rotated: "2026-11-01",
      maxAgeDays: 90,
    },
    {
      name: "SOON",
      where: "r",
      source: "s",
      rotated: "2026-09-01",
      maxAgeDays: 90,
    },
    {
      name: "LATE",
      where: "r",
      source: "s",
      rotated: "2026-01-01",
      maxAgeDays: 90,
    },
  ],
};

test("flags secrets within the warning window or overdue, not fresh ones", () => {
  const due = dueSecrets(registry, new Date("2026-10-01T00:00:00Z"));
  assert.deepEqual(
    due.map((s) => s.name),
    ["LATE"],
  );
  const soon = dueSecrets(registry, new Date("2026-11-20T00:00:00Z"));
  assert.deepEqual(
    soon.map((s) => s.name),
    ["SOON", "LATE"],
  );
  assert.match(report(soon), /LATE.*overdue/);
});

test("a malformed date fails loudly", () => {
  assert.throws(() =>
    dueSecrets(
      { warnDays: 1, secrets: [{ ...registry.secrets[0], rotated: "nope" }] },
      new Date(),
    ),
  );
});

test("the real registry holds names only, never values", () => {
  const text = readFileSync(
    new URL("../scripts/secret-registry.json", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(text, /BEGIN [A-Z ]*PRIVATE KEY|ghp_|github_pat_|cfut_/);
});
