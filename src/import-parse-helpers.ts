export const isJsonRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function readNonNegativeInt(
  item: Record<string, unknown>,
  key: string,
): number | null {
  if (!Object.hasOwn(item, key)) return null;
  const value = item[key];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function parseBoundedJson(
  raw: unknown,
  maxBytes: number,
): { ok: true; root: unknown } | { ok: false } {
  if (
    typeof raw !== "string" ||
    raw.length > maxBytes ||
    new TextEncoder().encode(raw).length > maxBytes
  )
    return { ok: false };
  try {
    return { ok: true, root: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}
