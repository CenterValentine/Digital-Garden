/** One short plain-text description on any item (PUBLISHED-THEMES-PLAN §10, phase 2). */
export const DESCRIPTION_MAX = 280;

/** An article's introduction may run a little longer than the note's description. */
export const INTRODUCTION_MAX = 600;

/** One line of plain text, or null when there is nothing in it. */
export function cleanDescription(value: unknown, max = DESCRIPTION_MAX): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, max);
  return text || null;
}

/** The tags chosen for readers: trimmed, unique, and a sensible number of them. */
export function cleanPublicTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags = value
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) => tag.trim().slice(0, 50))
    .filter(Boolean);
  return [...new Set(tags)].slice(0, 20);
}
