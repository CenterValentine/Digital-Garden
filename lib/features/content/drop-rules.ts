/**
 * What the file tree lets you drag, and what a row lets you drop INSIDE it.
 *
 * These rules used to live in a `canDrop` function FileTree handed to
 * react-arborist — a prop react-arborist 3.4 never reads (it reads only
 * `disableDrag` / `disableDrop`). None of them ever ran. Worse, every row
 * carries a `children` array, which react-arborist takes to mean "container":
 * the middle half of EVERY row — note, file, link — meant "drop inside it".
 * Released there, the row jumped under the note, the move route refused it
 * ("Cannot move content into a non-folder item"), and it snapped back with an
 * error. That is the "sometimes a drag doesn't stick" the owner reported,
 * long before databases existed.
 *
 * Now FileTree passes these rules through the props react-arborist reads, and
 * a drop over the middle of a row that can't take it lands BESIDE that row
 * (above or below, by which half of the row the pointer is in) instead of
 * being refused. The rules mirror what the move route accepts, so the tree
 * never sends a move the server is certain to refuse.
 *
 * Pure (no React, no react-arborist) so `tree:smooth:check` can pin them.
 */
import type { TreeNode } from "@/lib/domain/content/types";
import { isUuid } from "@/lib/domain/content/uuid";
import { canHoldContent, isHolderType } from "@/lib/domain/content/containers";
import { resolveDropForwardTarget } from "./shortcut-mirror";

/** The fields of a row these rules read. */
export type DropRuleRow = Pick<
  TreeNode,
  | "id"
  | "contentType"
  | "note"
  | "role"
  | "isShortcutMirror"
  | "windowRef"
  | "mirrorOf"
  | "shortcut"
  | "treeNodeKind"
  | "promotedFromTableId"
>;

/**
 * Rows that can't be picked up at all: a note's window rows (derived from a
 * Note Window in the note — not content held in a folder), and a row still
 * being created (`temp-…`: there is nothing on the server to move yet).
 */
export function isUndraggableRow(row: Pick<DropRuleRow, "id" | "isShortcutMirror" | "windowRef">): boolean {
  return Boolean(row.isShortcutMirror && row.windowRef) || row.id.startsWith("temp-");
}

/**
 * Whether `parent` can take `drags` INSIDE it — the same rules the move route
 * enforces:
 *  - a folder takes anything;
 *  - a folder-shortcut, or a folder seen inside one, forwards to the real
 *    folder (FileTree rewrites the destination before anything is sent);
 *  - any other projection, pending or virtual row (mirror, window row,
 *    `temp-`, people mount) takes nothing — its id names no content;
 *  - a shortcut that isn't a live folder pointer takes nothing;
 *  - a shortcut may be stored under any content;
 *  - anything that holds content takes anything (containers.ts — folders
 *    and, since 2026-12-02, every note; referenced media dropped on a note
 *    still files as a reference, which the move route decides);
 *  - a database takes its own promoted rows back, and other databases.
 */
export function acceptsDropInto(parent: DropRuleRow, drags: readonly DropRuleRow[]): boolean {
  if (drags.length === 0 || drags.some(isUndraggableRow)) return false;
  if (resolveDropForwardTarget(parent as TreeNode)) return true;
  if (parent.treeNodeKind && parent.treeNodeKind !== "content") return false;
  if (parent.isShortcutMirror || !isUuid(parent.id)) return false;
  if (parent.contentType === "shortcut") return false;
  if (parent.contentType === "folder") return true;
  if (drags.every((drag) => drag.contentType === "shortcut")) return true;
  if (canHoldContent(parent)) return true;
  if (parent.contentType === "data") {
    return drags.every(
      (drag) => drag.promotedFromTableId === parent.id || drag.contentType === "data",
    );
  }
  return false;
}

/**
 * react-arborist's `disableDrop` question: refuse this drop? (`true` = no
 * line, no highlight, nothing sent.)
 *
 * - `target`: the row the drop goes inside, null for the top level.
 * - `holder`: that row's own parent, null for the top level.
 * - `insideRow`: react-arborist reported the drop as "inside the row" (the
 *   pointer is over the middle of it) rather than between rows.
 * - `holderWithinDrags`: the holder is one of the dragged rows or under one.
 *
 * A row that can't take the drag inside it still allows a drop over its
 * middle when the row's own list can take it: FileTree places that drop
 * BESIDE the row. A drop BETWEEN rows of a list that can't take it is refused.
 */
export function dropRefused(args: {
  target: DropRuleRow | null;
  holder: DropRuleRow | null;
  drags: readonly DropRuleRow[];
  insideRow: boolean;
  holderWithinDrags: boolean;
}): boolean {
  const { target, holder, drags, insideRow, holderWithinDrags } = args;
  if (drags.length === 0 || drags.some(isUndraggableRow)) return true;
  if (!target) return false;
  if (acceptsDropInto(target, drags)) return false;
  if (!insideRow) return true;
  if (!holder) return false;
  if (holderWithinDrags) return true;
  return !acceptsDropInto(holder, drags);
}

/** The content a row stands for: a shortcut's mirror row stands for its original. */
export function realIdOfRow(row: Pick<DropRuleRow, "id" | "isShortcutMirror" | "mirrorOf">): string {
  return row.isShortcutMirror && row.mirrorOf ? row.mirrorOf : row.id;
}

/**
 * Whether the drop would put a dragged item inside itself — judged by REAL
 * ids, the way the move route judges it (`checkIsDescendant`).
 *
 * react-arborist refuses a drop into the dragged row or anything under it,
 * but only by the rows on screen. A shortcut shows a real folder a second
 * time, under other row ids, so the same folder can appear "beside" its own
 * contents: a shortcut in A/B/C pointing at A shows B, and dragging that B
 * onto the real C looks legal — but C is inside B. The server always refused
 * it (nothing could be corrupted), yet the row vanished, then came back with
 * an error. This refuses it before release instead.
 *
 * `destinationRealId`: the real folder the drop lands in (null = the vault's
 * top level, inside nothing). `parentOf`: real parent ids for every loaded
 * row, plus the view root's ancestors — a shortcut in a view can point ABOVE
 * the view, so the view itself can be inside a dragged folder.
 */
export function wouldNestInItself(
  destinationRealId: string | null,
  dragRealIds: readonly string[],
  parentOf: (id: string) => string | null | undefined,
): boolean {
  if (!destinationRealId) return false;
  const dragged = new Set(dragRealIds);
  const seen = new Set<string>();
  for (let at: string | null | undefined = destinationRealId; at && !seen.has(at); at = parentOf(at)) {
    if (dragged.has(at)) return true;
    seen.add(at);
  }
  return false;
}

/**
 * The note whose TEXT holds `row` (an image or audio embedded there), when
 * that note isn't `destinationNoteId` — i.e. dropping the row onto that
 * destination would pull it away from the text that shows it. Null when the
 * row isn't in a note's text, or is in the destination's own text.
 *
 * Owner, 2026-10-06: referenced content in a note's text stays with that
 * note. Filing it under another note used to succeed silently: the tree then
 * showed it under the new note while the old note still displayed it — and
 * deleting the new note (which trashes what it owns) would have trashed the
 * image the old note still shows. Dropping it into a FOLDER was already
 * refused the same way (it snaps back, "still embedded in …").
 */
export function inTextElsewhere(
  row: Pick<TreeNode, "reference">,
  destinationNoteId: string,
): { id: string; title: string } | null {
  const inTextOf = row.reference?.via === "text" ? row.reference.inTextOf : null;
  return inTextOf && inTextOf.id !== destinationNoteId ? inTextOf : null;
}

/** Which half of a row the pointer is over during a drag. */
export type DropEdge = "above" | "below";

/** The edge for a pointer at `clientY` over a row spanning `top`..`top+height`. */
export function dropEdgeAt(clientY: number, top: number, height: number): DropEdge {
  return clientY < top + height / 2 ? "above" : "below";
}

/**
 * Where a drop released over the middle of a row that can't take it lands:
 * among that row's own siblings, at the row's position (`above`) or just
 * after it (`below`). The index is in the same space react-arborist uses —
 * the rendered children of the row's parent.
 */
export function besideRowIndex(rowIndex: number, edge: DropEdge): number {
  return edge === "above" ? rowIndex : rowIndex + 1;
}

/**
 * How long the pointer must rest on a note that holds nothing yet before a
 * drop there nests inside it (owner D2, 2026-12-02). Every note can hold
 * content now, so without this a reorder that wobbles over a row's middle
 * would nest the item. Until it arms, the row behaves like one that can't
 * take the drop: a line on the half the pointer is in, and the drop lands
 * beside it. Folders, and notes that already hold content, take a drop at
 * once — there, nesting is clearly what the row is for.
 */
export const NEST_DWELL_MS = 600;

/**
 * Whether a drop over the middle of `row` must wait for the dwell before it
 * nests: a holder (a note) with no primary children, receiving at least one
 * non-referenced item. Referenced media filing onto a note is the reference
 * grammar and stays immediate, as before.
 */
export function needsNestDwell(
  row: Pick<TreeNode, "contentType" | "children">,
  drags: readonly Pick<DropRuleRow, "role">[],
): boolean {
  if (!isHolderType(row)) return false;
  if (drags.every((drag) => drag.role === "referenced")) return false;
  const holdsPrimary = (row.children ?? []).some(
    (child) => child.role !== "referenced" && !child.isNestedReference,
  );
  return !holdsPrimary;
}

