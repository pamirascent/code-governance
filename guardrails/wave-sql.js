/** @typedef {import("./ar085-ar096-rules.js").Report} Report */
const identifier = '(?:"(?:[^"]|"")+"|[a-z_][\\w$]*)';
const table = identifier + "(?:\\s*\\.\\s*" + identifier + ")?";
const create = new RegExp(
  "\\bcreate\\s+(?:(?:temporary|temp|unlogged)\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?(" +
    table +
    ")\\s*\\(",
  "i",
);
const force = new RegExp(
  "\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(" +
    table +
    ")\\s+(no\\s+)?force\\s+row\\s+level\\s+security\\b",
  "i",
);
const schema = new RegExp(
  "\\bcreate\\s+schema\\s+(?:if\\s+not\\s+exists\\s+)?(?:authorization\\s+)?(" +
    identifier +
    ")",
  "i",
);
/** @param {string} name */
function normalizeTableName(name) {
  return JSON.stringify(
    Array.from(
      name.matchAll(/"((?:[^"]|"")+)"|[\w$]+/g),
      (m) => m[1] ?? m[0].toLowerCase(),
    ),
  );
}
const formatForce =
  /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:(?:"(?:[^"]|"")+"|[a-z_][\w$]*)\s*\.\s*)?)%(?:I|s)\s+(no\s+)?force\s+row\s+level\s+security\b/i;
/** @param {string} template @param {number} index */
function formatArgIndex(template, index) {
  let slot = 0;
  for (const m of template.slice(0, index).matchAll(/%%|%(\d+\$)?[sIL]/g)) {
    if (m[0] === "%%") continue;
    slot = m[1] ? Number.parseInt(m[1], 10) : slot + 1;
  }
  return slot;
}
/** @param {string} source @param {Map<string, number>} required @param {Report} report */
function applyDollarLoopForceRls(source, required, report) {
  const noComments = source.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (m) =>
    " ".repeat(m.length),
  );
  for (const block of noComments.matchAll(
    /'(?:''|[^'])*'|(\$(?:\w+)?\$)([\s\S]*?)\1/g,
  )) {
    if (block[0].startsWith("'")) continue;
    const body = block[2] ?? "";
    const bodyOffset = block.index + (block[1]?.length ?? 0);
    for (const loop of body.matchAll(
      /\bforeach\s+(\w+)\s+in\s+array\s+array\[([\s\S]*?)\]\s*loop\b([\s\S]*?)\bend\s+loop\s*;/gi,
    )) {
      const loopVar = (loop[1] ?? "").toLowerCase();
      const tables = Array.from(loop[2]?.matchAll(/'([^']+)'/g) ?? [], (m) =>
        (m[1] ?? "").trim(),
      ).filter(Boolean);
      const loopBody = loop[3] ?? "";
      for (const exec of loopBody.matchAll(
        /\bexecute\s+format\s*\(\s*'((?:''|[^'])*)'\s*,\s*([^)]+)\)/gi,
      )) {
        const template = (exec[1] ?? "").replace(/''/g, "'");
        const args = (exec[2] ?? "").split(",").map((a) => a.trim());
        const matched = formatForce.exec(template);
        if (!matched) continue;
        const arg = args[formatArgIndex(template, matched.index)];
        if (arg?.toLowerCase() !== loopVar) continue;
        const prefix = matched[1] ?? "";
        const at =
          bodyOffset +
          loop.index +
          loop[0].indexOf(loopBody) +
          (exec.index ?? 0);
        if (matched[2]) {
          report(
            "pg17-force-rls",
            at,
            "PG17: Keep FORCE ROW LEVEL SECURITY enabled.",
          );
          continue;
        }
        for (const tbl of tables) {
          const full = tbl.includes(".") || !prefix ? tbl : prefix + tbl;
          required.delete(normalizeTableName(full));
        }
      }
    }
  }
}
/** @param {string} source @param {string} path @param {Report} report @param {string[]} [allowed] */
export function checkMigration(source, path, report, allowed = ["public"]) {
  if (!/\/\d{14}_[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*_\d+\.sql$/.test(path))
    report(
      "pg17-migration-name",
      0,
      "PG17: Use YYYYMMDDHHMMSS_<scope>_<seq>.sql.",
    );
  const required = new Map();
  const active = source.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|(\$(?:\w+)?\$)[\s\S]*?\1/g,
    (m) => " ".repeat(m.length),
  );
  for (const item of active.matchAll(/[^;]+/g)) {
    const stmt = item[0];
    const at = item.index + stmt.search(/\S/);
    const created = create.exec(stmt);
    if (
      created?.[1] &&
      /(?:^|,)\s*(?:"(?:workspace|tenant)_id"|(?:workspace|tenant)_id\b)/i.test(
        stmt.slice(created.index + created[0].length),
      )
    )
      required.set(normalizeTableName(created[1]), at);
    const altered = force.exec(stmt);
    if (altered?.[1]) {
      const key = normalizeTableName(altered[1]);
      if (!altered[2]) required.delete(key);
      else
        report(
          "pg17-force-rls",
          at,
          "PG17: Keep FORCE ROW LEVEL SECURITY enabled.",
        );
    }
    if (/\bgrant\s+[^;]*?\b(?:create|all)\b[^;]*?\bon\s+database\b/i.test(stmt))
      report(
        "pg17-no-database-create",
        at,
        "PG17: Grant only required database privileges, excluding CREATE.",
      );
    if (/\bgrant\s+[^;]*?\bto\s+(?:[\w".-]+\s*,\s*)*public\b/i.test(stmt))
      report(
        "pg17-no-public",
        at,
        "PG17: Grant to an explicit application role.",
      );
    const made = schema.exec(stmt);
    if (
      made?.[1] &&
      !allowed.some(
        (name) => normalizeTableName(made[1] ?? "") === JSON.stringify([name]),
      )
    )
      report(
        "pg17-schema",
        at,
        "PG17: Use an approved schema or register it in wave89.allowedSchemas.",
      );
  }
  applyDollarLoopForceRls(source, required, report);
  for (const at of required.values())
    report(
      "pg17-force-rls",
      at,
      "PG17: Add ALTER TABLE for this tenant table with FORCE ROW LEVEL SECURITY.",
    );
}
