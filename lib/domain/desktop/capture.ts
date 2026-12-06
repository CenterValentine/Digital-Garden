/**
 * Quick capture (DESKTOP-APP-PLAN M2): a global hotkey in the desktop app opens
 * a small window; what you type lands at the end of today's daily note.
 *
 * Server side is two existing routes, no new write path:
 *   POST /api/periodic-notes/resolve  { kind: "daily", localDateTime } → today's note id
 *   POST /api/content/content/[id]/append { content }                  → collab-safe append
 *                                                                        (writeNoteContent)
 * This module holds the pure pieces the capture page uses; pinned by
 * `pnpm desktop:capture:check`.
 */

import type { JSONContent } from "@tiptap/core";

/**
 * `YYYY-MM-DDTHH:mm:ss` in the device's LOCAL time, the shape the periodic-notes
 * resolver expects (same as the daily-notes extension's moment() format), so
 * "today" is the user's today, not the server's.
 */
export function localDateTime(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  );
}

/** Nothing worth saving: empty or only whitespace. */
export function isBlankCapture(text: string): boolean {
  return text.trim().length === 0;
}

/** `HH:mm` in local time, for a timestamped capture format. */
export function captureTimeLabel(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/**
 * Turn what was typed into the blocks appended to today's note.
 *
 * `toDoc` converts Markdown to a TipTap doc (the page passes the app's
 * `markdownToTiptap`, so lists, links, bold and code work); injected so this
 * stays pure and testable.
 *
 * TODO(owner): choose how a capture appears in the daily note. Options:
 *   • as typed (default below): the Markdown, nothing added.
 *   • timestamped: prefix the first line with `**${captureTimeLabel(now)}** `,
 *     so a day of captures reads as a log (careful if the text starts with a
 *     list or heading; prefixing "- item" breaks the list).
 *   • a bullet per capture, or a callout block, if captures should stand apart
 *     from hand-written text in the same note.
 * The append route already puts an empty paragraph before the blocks when the
 * note isn't empty, so each capture starts on its own line.
 */
export function buildCaptureDoc(
  text: string,
  now: Date,
  toDoc: (markdown: string) => JSONContent,
): JSONContent {
  void now;
  const doc = toDoc(text.trim());
  return { type: "doc", content: Array.isArray(doc.content) ? doc.content : [] };
}
