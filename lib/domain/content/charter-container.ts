/**
 * The charter flag on a note.
 *
 * #327 made charter notes the first notes to hold content; since 2026-12-02
 * EVERY note does, and which content holds content lives in one table,
 * `containers.ts` (`HOLDING_POLICY`). The charter flag no longer gates
 * nesting. It still drives the charter's icon and its AI semantics.
 * `holdsContent` stays here as the name #327's callers import.
 *
 * Pure — no Prisma, no React.
 */

import { canHoldContent } from "./containers";

export const CHARTER_FLAG_KEY = "charter";
export const CHARTER_DESCRIPTION_KEY = "charterDescription";
/** Pre-rename storage keys — read-only compatibility, never written. */
export const LEGACY_CHARTER_FLAG_KEY = "playbook";
export const LEGACY_CHARTER_DESCRIPTION_KEY = "playbookDescription";

/** Does this note's metadata mark it as a charter (either key generation)? */
export function isCharterMetadata(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object") return false;
  const m = metadata as Record<string, unknown>;
  return m[CHARTER_FLAG_KEY] === true || m[LEGACY_CHARTER_FLAG_KEY] === true;
}

/** The fields of a tree row (or content response) this module reads. */
export interface ContainerProbe {
  contentType: string | null | undefined;
  /** NotePayload.metadata as the tree / content API carries it. */
  note?: unknown;
}

/** A note marked as a charter. */
export function isCharterNote(row: ContainerProbe): boolean {
  return row.contentType === "note" && isCharterMetadata(row.note);
}

/**
 * Content that new items can be created in, pasted into and dropped into —
 * `canHoldContent` (containers.ts). Shortcut-folders forward to their target
 * before this question is asked (shortcut-mirror.ts).
 */
export function holdsContent(row: ContainerProbe): boolean {
  return canHoldContent(row);
}
