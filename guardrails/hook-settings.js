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
