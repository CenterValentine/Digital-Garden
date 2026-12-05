"use client";

/**
 * Drag-to-reorder for a short vertical list (a column's options, a view's
 * card fields) — native HTML5 drag from a grip, dropped by POINTER HEIGHT.
 *
 * Owner report (2026-12-02): dragging to the very top or bottom often did
 * nothing on the first try. Two causes, both fixed here:
 *  - Only the ROWS were drop targets. Moving to the end, you let go below
 *    the last row (in the gap, over "Add option"); moving to the top,
 *    just above the first — no row there, so the drop went nowhere. Now the
 *    whole list (padded past its ends by the caller) takes the drop, and
 *    the slot is computed from the pointer: before the first row whose
 *    midpoint is below it, else at the end.
 *  - The dragged row's state changed INSIDE `dragstart`. Chrome can abort a
 *    native drag whose source is re-rendered during that event; the state
 *    now lands on the next frame.
 *
 * Usage: spread `listProps` on the list, `rowProps(i)` on each row (it marks
 * the row for the hit-test), `gripProps(i)` on its grip, and read
 * `lineBefore(i)` / `lineAfterLast` for the insertion indicator.
 */

import { useRef, useState } from "react";

const ROW_ATTR = "data-reorder-row";

/**
 * Where a drag ends up: `slot` is an insertion point (0…count, "before row
 * slot"); moving `from` there lands at this final index. Pure, for a gate.
 */
export function finalIndexForSlot(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot;
}

export function useListReorder(args: {
  /** Rows that may be reordered: the first `count` rows of the list. */
  count: number;
  onMove: (from: number, to: number) => void;
  enabled?: boolean;
}) {
  const { count, onMove, enabled = true } = args;
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  // The drag's source as of `dragstart` — readable before React re-renders.
  const fromRef = useRef<number | null>(null);

  const reset = () => {
    fromRef.current = null;
    setDragIndex(null);
    setSlot(null);
  };

  const slotAt = (list: HTMLElement, clientY: number): number => {
    const rows = [...list.querySelectorAll<HTMLElement>(`[${ROW_ATTR}]`)].slice(0, count);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return i;
    }
    return rows.length;
  };

  const listProps = {
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (fromRef.current === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const next = slotAt(e.currentTarget, e.clientY);
      if (next !== slot) setSlot(next);
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      const from = fromRef.current;
      if (from === null) return;
      e.preventDefault();
      const to = finalIndexForSlot(from, slotAt(e.currentTarget, e.clientY));
      if (to !== from) onMove(from, to);
      reset();
    },
  };

  const rowProps = (_i: number) => ({ [ROW_ATTR]: "" });

  const gripProps = (i: number, id: string) => ({
    draggable: enabled && i < count,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      e.dataTransfer.effectAllowed = "move";
      // Firefox starts no drag without data.
      e.dataTransfer.setData("text/plain", id);
      const row = e.currentTarget.closest<HTMLElement>(`[${ROW_ATTR}]`);
      if (row) e.dataTransfer.setDragImage(row, 8, 12);
      fromRef.current = i;
      // Next frame: re-rendering the source inside dragstart can abort it.
      requestAnimationFrame(() => setDragIndex(i));
    },
    onDragEnd: reset,
  });

  // No line where the drop would change nothing (just above or below itself).
  const meaningful = (s: number | null) =>
    s !== null && dragIndex !== null && s !== dragIndex && s !== dragIndex + 1;

  return {
    dragIndex,
    listProps,
    rowProps,
    gripProps,
    lineBefore: (i: number) => meaningful(slot) && slot === i,
    lineAfterLast: meaningful(slot) && slot === count,
  };
}
