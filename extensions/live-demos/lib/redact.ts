/**
 * A draft address (`draft-<token>.<origin>`) is a credential (§4.5): whoever
 * has it sees the owner's unpublished files for two hours. Render results go
 * to an AI and possibly into a transcript, so every URL and every free-text
 * message (Chrome quotes full URLs in console errors) is redacted first.
 *
 * Pure. Pinned by `pnpm demos:tools:check`.
 */

/** Hide the draft token: `http://draft-abc…xyz.demos.localhost:3016/x` → `draft:/x`. */
export function redactDraftUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.hostname.startsWith("draft-")) return `draft:${url.pathname}${url.search}`;
    return raw;
  } catch {
    return raw;
  }
}

/** Hide draft addresses anywhere in free text (Chrome quotes full URLs in console messages). */
export function redactDraftText(text: string): string {
  return text.replace(/https?:\/\/draft-[a-z2-7]{26}\.[^/\s'"`)]+/g, "draft:");
}
