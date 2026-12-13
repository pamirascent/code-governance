import { createHash } from "node:crypto";
/** @param {string | undefined} text @returns {{ hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] } }} */
export function parseSettings(text) {
  try {
    return JSON.parse(text ?? "{}");
  } catch {
    return {};
  }
}

/**
 * @param {ReturnType<typeof parseSettings>} settings
 * @param {{ matcher?: string; hooks?: { command?: string }[] }} entry
 */
export function hasHookEntry(settings, entry) {
  return (settings.hooks?.PreToolUse ?? []).some(
    (have) =>
      have.matcher === entry.matcher &&
      (entry.hooks ?? []).every((hook) =>
        (have.hooks ?? []).some((h) => h.command === hook.command),
      ),
  );
}

/** @param {ReturnType<typeof parseSettings>} settings
 * @param {Array<{ matcher?: string; hooks?: {command?:string}[] }>} entries
 */
export function migrateHook(settings, entries) {
  settings.hooks ??= {};
  settings.hooks.PreToolUse ??= [];
  for (const entry of entries) {
    for (const group of settings.hooks.PreToolUse) {
      if (group.matcher !== entry.matcher) continue;
      for (const hook of group.hooks ?? []) {
        if (
          hook.command ===
          'node "$CLAUDE_PROJECT_DIR/.claude/hooks/no-bypass.js"'
        )
          hook.command =
            entry.hooks?.[0]?.command ?? "pnpm exec bps-no-bypass-hook";
      }
    }
    if (!hasHookEntry(settings, entry)) settings.hooks.PreToolUse.push(entry);
  }
}

/** @param {string} content @param {string} canonical */
export function verifyCopy(content, canonical) {
  if (
    content !== canonical &&
    createHash("sha256").update(content).digest("hex") !==
      "fa364fc0817088aa75b43a0c943bfbd517bba29ebfbe3030327419a32e3b9ca5"
  )
    throw new Error(
      "Refusing to remove a customized no-bypass hook. Review the local changes before migrating.",
    );
}

/** @param {string} template @param {boolean} own @param {boolean} npm */
export function settingsEntries(template, own, npm) {
  const command = own
    ? "pnpm --silent run"
    : npm
      ? "npx --no-install"
      : "pnpm exec";
  return (
    parseSettings(
      template.replace(
        "pnpm exec bps-no-bypass-hook",
        command + " bps-no-bypass-hook",
      ),
    ).hooks?.PreToolUse ?? []
  );
}
