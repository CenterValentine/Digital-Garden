/**
 * Which content HOLDS other content in the tree.
 *
 * A folder always has. A charter note does too (owner, 2026-12-02): a
 * charter commissions work, and the work it commissions belongs under it —
 * the user's own structure, not a parallel list kept somewhere else
 * (PRODUCT-PRINCIPLES.md, principle 1). Its children are ordinary content:
 * stored with `parentId` = the charter, primary, free to drag in and out.
 * They are NOT references (no `ownedByNoteId`, no reference chip), which is
 * what keeps them movable — references deliberately resist moving.
 *
 * Only the AFFORDANCE (drop inside, create inside) is gated on the charter
 * flag. Rendering is data-driven: a note that is unmarked keeps whatever it
 * already holds, shows it, and lets it be dragged out — nothing cascades when
 * the flag goes (tree nesting is organizational; see the
 * tree-nesting-is-organizational doctrine).
 *
 * Pure — no Prisma, no React — so the tree's drop rules, the context menu,
 * the main panel and the move route all read the same predicate.
 */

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

/** A note marked as a charter — it accepts content inside it. */
export function isCharterNote(row: ContainerProbe): boolean {
  return row.contentType === "note" && isCharterMetadata(row.note);
}

/**
 * Content that new items can be created in and dropped into, the way a
 * folder takes them. (Shortcut-folders forward to their target before this
 * question is asked; see shortcut-mirror.ts.)
 */
export function holdsContent(row: ContainerProbe): boolean {
  return row.contentType === "folder" || isCharterNote(row);
}
