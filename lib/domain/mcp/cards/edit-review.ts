/**
 * The edit review card's decisions (MCP-APPS-PLAN §2.3, D20) — pure, so
 * `pnpm mcp:apps:check` runs every branch without a database.
 *
 * After an AI edits a note the card offers Keep and Revert. Two rules:
 *
 *  1. REVERT HAS A DEADLINE. The pre-edit document is kept one day
 *     (`NOTE_HISTORY_TTL_MS`). The card says "Revert available until …" and
 *     never offers a revert that cannot work.
 *  2. REVERT NEVER WIPES THE USER'S LATER EDITS. At write time the server notes
 *     a fingerprint of the text the note should read once the edit landed. At
 *     revert time it fingerprints the note as it is NOW; only an exact match
 *     proceeds.
 *
 * Why text and not the content stamp the plan first named: a note with a live
 * collaborative copy is re-stamped by the Hocuspocus store hook seconds AFTER an
 * AI write, so a stamp compare would call the user's untouched note "edited
 * since" in exactly the common case (watching the AI edit an open note). Text is
 * stable under that lag. A formatting-only change by the user is not seen — the
 * trade for not refusing every open note.
 */

import { createHash } from "node:crypto";
import { NOTE_HISTORY_TTL_MS } from "@/lib/domain/content/note-history-envelope";

/** Where the edit's facts live in a tool result's `_meta` (never `structuredContent`). */
export const EDIT_META_KEY = "garden/edit";

/** The card's app-only revert call. */
export const REVERT_TOOL = "garden_revert_edit";

export interface EditFacts {
  /** The `ContentHistory` version holding the pre-edit document; null = nothing to restore. */
  version: number | null;
  mode: "append" | "replace";
  /** ISO time of the edit. */
  at: string;
  /** ISO time after which the pre-edit document is gone. */
  until: string;
  /** Fingerprint of the text the note should read right after the edit; "" when there is no revert. */
  expect: string;
  blocksBefore: number;
  blocksAfter: number;
  charsBefore: number;
  charsAfter: number;
}

/** Opaque and stable: a whitespace-normalised hash of the note's plain text. */
export function textFingerprint(text: string): string {
  const normalised = text.replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalised).digest("hex").slice(0, 24);
}

export function buildEditFacts(input: {
  version: number | null | undefined;
  mode: "append" | "replace";
  at: Date;
  /** Plain text the note should read right after the edit; undefined when no revert is possible. */
  expectedText: string | undefined;
  blocksBefore: number;
  blocksAfter: number;
  charsBefore: number;
  charsAfter: number;
}): EditFacts {
  const canRevert = typeof input.version === "number" && input.expectedText !== undefined;
  return {
    version: canRevert ? (input.version as number) : null,
    mode: input.mode,
    at: input.at.toISOString(),
    until: new Date(input.at.getTime() + NOTE_HISTORY_TTL_MS).toISOString(),
    expect: canRevert ? textFingerprint(input.expectedText as string) : "",
    blocksBefore: input.blocksBefore,
    blocksAfter: input.blocksAfter,
    charsBefore: input.charsBefore,
    charsAfter: input.charsAfter,
  };
}

export type RevertDecision = "ok" | "no-snapshot" | "expired" | "already" | "edited-since";

/** Fingerprints, never text: the decision needs only whether they match. */
export function decideRevert(input: {
  now: Date;
  /** ISO `until` from the edit's facts, re-derived by the server from the history row. */
  until: Date;
  hasSnapshot: boolean;
  /** The note's text right now. */
  current: string;
  /** What the note should read if nobody touched it since the AI's edit. */
  expect: string;
  /** What the note read before the AI's edit (the snapshot). */
  before: string;
}): RevertDecision {
  if (!input.hasSnapshot) return "no-snapshot";
  if (input.now.getTime() > input.until.getTime()) return "expired";
  const current = textFingerprint(input.current);
  if (current === input.expect) return "ok";
  if (current === textFingerprint(input.before)) return "already";
  return "edited-since";
}

/** What each refusal says, in plain words — the card shows these as written. */
export const REVERT_REFUSALS: Record<Exclude<RevertDecision, "ok">, string> = {
  "no-snapshot": "There is no earlier version to restore — the note was empty before this edit.",
  expired: "The earlier version is no longer kept (the garden keeps one day), so it can't be restored here.",
  already: "The note already reads as it did before this edit — nothing to revert.",
  "edited-since": "You've edited this note since — open it to review the changes instead of reverting.",
};
