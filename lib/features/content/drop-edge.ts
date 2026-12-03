/**
 * Where the pointer is during a tree drag: which row, which half of it, and
 * since when.
 *
 * react-arborist reports a drop released over the middle of a row as "inside
 * that row" with no position, so when the row can't take the drop FileTree
 * places it beside the row instead (drop-rules.ts) — and needs to know which
 * side. The row's own `dragover` handler (FileNode) records it here, the same
 * value the row uses to draw its line, so the preview and the result agree.
 *
 * Since every note can hold content (2026-12-02), a note that holds nothing
 * yet only takes a drop inside after the pointer has rested on it for
 * NEST_DWELL_MS (drop-rules.ts `needsNestDwell`). `takesDropInside` is the
 * ONE answer to "inside or beside?" — FileNode's preview, FileTree's
 * `disableDrop` and its release handler all ask it, so what the row shows is
 * where the item lands.
 */
import type { TreeNode } from "@/lib/domain/content/types";
import {
  acceptsDropInto,
  needsNestDwell,
  NEST_DWELL_MS,
  type DropEdge,
  type DropRuleRow,
} from "./drop-rules";

let last: { rowId: string; edge: DropEdge; since: number } | null = null;

/** Record the pointer over `rowId`; returns when it arrived on that row. */
export function noteDropEdge(rowId: string, edge: DropEdge): number {
  if (last?.rowId === rowId) {
    if (last.edge !== edge) last = { ...last, edge };
    return last.since;
  }
  last = { rowId, edge, since: Date.now() };
  return last.since;
}

/** The edge last seen over `rowId`; "below" if the pointer never registered there. */
export function dropEdgeFor(rowId: string): DropEdge {
  return last?.rowId === rowId ? last.edge : "below";
}

/** How long the pointer has been over `rowId` in this drag (0 if it isn't). */
export function dwellOn(rowId: string, now: number = Date.now()): number {
  return last?.rowId === rowId ? now - last.since : 0;
}

/** Forget the hover when a drag ends, so the next drag starts unarmed. */
export function clearDropHover(): void {
  last = null;
}

/**
 * Would a drop released over the middle of `row` go INSIDE it? It must
 * accept the drags (drop-rules.ts), and a note that holds nothing yet must
 * have been rested on for NEST_DWELL_MS first.
 */
export function takesDropInside(
  row: DropRuleRow & Pick<TreeNode, "children">,
  drags: readonly DropRuleRow[],
  now: number = Date.now(),
): boolean {
  if (!acceptsDropInto(row, drags)) return false;
  if (!needsNestDwell(row, drags)) return true;
  return dwellOn(row.id, now) >= NEST_DWELL_MS;
}
