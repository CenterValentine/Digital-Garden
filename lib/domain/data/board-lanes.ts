/**
 * Kanban lanes for a Status/Select column: their order and which are shown.
 *
 * ORDER is the column's option order (owner, 2026-12-02) — plus one lane
 * that isn't an option: "No <column>", the rows with no value. It can be
 * placed anywhere among the options in the column editor, where it appears
 * as a placeholder row. Its place is stored on the column as the option it
 * FOLLOWS (`config.noValueAfter`), not an index, so adding or removing
 * options never silently moves it:
 *   - absent     → last (the default, and where it always was);
 *   - null       → first;
 *   - an id      → right after that option; an id that no longer exists
 *                  falls back to last.
 *
 * HIDDEN lanes are per VIEW (`view.config.hiddenGroups`): hiding a lane on
 * one Kanban touches no other view and no data.
 *
 * Pure — the column editor, the board and a gate all read it.
 */

/** The placeholder's id in the editor's combined list. Never stored. */
export const NO_VALUE_ENTRY = "__no_value__";
/** The "No <column>" lane's id on the board (and in `hiddenGroups`). */
export const NO_VALUE_LANE = "__ungrouped__";

/** Option ids with the no-value placeholder placed per `noValueAfter`. */
export function withNoValueEntry(
  optionIds: readonly string[],
  noValueAfter: string | null | undefined
): string[] {
  const out = [...optionIds];
  if (noValueAfter === null) {
    out.unshift(NO_VALUE_ENTRY);
    return out;
  }
  const at = noValueAfter === undefined ? -1 : out.indexOf(noValueAfter);
  if (at === -1) out.push(NO_VALUE_ENTRY);
  else out.splice(at + 1, 0, NO_VALUE_ENTRY);
  return out;
}

/** The inverse: option order, and where the placeholder sits (undefined = last). */
export function splitNoValueEntry(combined: readonly string[]): {
  optionIds: string[];
  noValueAfter: string | null | undefined;
} {
  const at = combined.indexOf(NO_VALUE_ENTRY);
  const optionIds = combined.filter((id) => id !== NO_VALUE_ENTRY);
  if (at === -1 || at === combined.length - 1) return { optionIds, noValueAfter: undefined };
  if (at === 0) return { optionIds, noValueAfter: null };
  return { optionIds, noValueAfter: combined[at - 1] };
}

/** Move one entry; out-of-range or no-op moves return the list unchanged. */
export function moveEntry<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * The board's lane order: the (already sorted) option ids with the
 * no-value lane placed per `noValueAfter`.
 */
export function boardLaneOrder(
  sortedOptionIds: readonly string[],
  noValueAfter: string | null | undefined
): string[] {
  return withNoValueEntry(sortedOptionIds, noValueAfter).map((id) =>
    id === NO_VALUE_ENTRY ? NO_VALUE_LANE : id
  );
}

/** Toggle a lane in a view's hidden list. */
export function toggleHiddenLane(hidden: readonly string[] | undefined, laneId: string): string[] {
  const set = new Set(hidden ?? []);
  if (set.has(laneId)) set.delete(laneId);
  else set.add(laneId);
  return [...set];
}

/**
 * The column a board groups by: the view's choice when it is a groupable
 * column, else the first Status, then the first Select. Checkbox grouping
 * is explicit-only (a two-lane board is rarely what "board" meant). One
 * rule for the board and the View as panel, so the panel never offers the
 * grouping column as a card field when it is chosen automatically.
 */
export function resolveBoardGroupColumn<C extends { id: string; type: string; deletedAt?: unknown }>(
  columns: readonly C[],
  groupByColumnId: string | null | undefined
): C | null {
  const live = columns.filter((c) => !c.deletedAt);
  return (
    live.find(
      (c) =>
        c.id === groupByColumnId &&
        (c.type === "status" || c.type === "select" || c.type === "checkbox")
    ) ??
    live.find((c) => c.type === "status") ??
    live.find((c) => c.type === "select") ??
    null
  );
}
