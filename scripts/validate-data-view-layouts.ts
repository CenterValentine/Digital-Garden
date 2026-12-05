/**
 * Database "View as" gate (lib/domain/data/view-layouts.ts).
 * Runs with `pnpm data:view-layouts:check`; in `build`, so in `ci:gates`.
 *
 * Pins the owner's rule (2026-12-02): picking a layout OPENS the saved view
 * with that layout — creating it the first time — and never re-lays-out the
 * view on screen. Plus: the switcher and the views route offer exactly the
 * modes with a renderer, from one list.
 */

import assert from "node:assert/strict";
import { finalIndexForSlot } from "../components/content/views/use-list-reorder";
import { readFileSync } from "node:fs";
import {
  resolveBoardGroupColumn,
  AUTO_CARD_FIELDS,
  planCardFields,
  boardLaneOrder,
  moveEntry,
  NO_VALUE_ENTRY,
  NO_VALUE_LANE,
  splitNoValueEntry,
  toggleHiddenLane,
  withNoValueEntry,
  DATA_LAYOUT_OPTIONS,
  IMPLEMENTED_DATA_VIEW_MODES,
  decideOpenAs,
  layoutOfMode,
  modeOfLayout,
  type DataViewMode,
} from "../lib/domain/data";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}

const view = (id: string, mode: DataViewMode) => ({ id, mode });
const grid = view("g", "grid");
const board = view("b", "board");
const board2 = view("b2", "board");
const form = view("f", "form");

console.log("open as — never change the view on screen");
check("picking the layout already on screen does nothing", () => {
  assert.deepEqual(decideOpenAs({ kind: "grid", views: [grid], activeViewId: "g", canWrite: true }), { stay: true });
  assert.deepEqual(decideOpenAs({ kind: "kanban", views: [grid, board], activeViewId: "b", canWrite: true }), { stay: true });
});
check("an existing view with that layout is opened (first in tab order)", () => {
  assert.deepEqual(
    decideOpenAs({ kind: "kanban", views: [grid, board, board2], activeViewId: "g", canWrite: true }),
    { switchTo: "b" }
  );
});
check("no such view → create one in that mode, named for the layout", () => {
  assert.deepEqual(decideOpenAs({ kind: "kanban", views: [grid], activeViewId: "g", canWrite: true }), {
    create: { mode: "board", name: "Kanban" },
  });
  assert.deepEqual(decideOpenAs({ kind: "canvas", views: [grid], activeViewId: "g", canWrite: true }), {
    create: { mode: "canvas", name: "Canvas" },
  });
});
check("no such view and read-only → refused with a reason, nothing created", () => {
  const d = decideOpenAs({ kind: "dashboard", views: [grid], activeViewId: "g", canWrite: false });
  assert.ok(d.refused && !d.create && !d.switchTo);
  // …but switching to a view that exists needs no write access.
  assert.deepEqual(decideOpenAs({ kind: "kanban", views: [grid, board], activeViewId: "g", canWrite: false }), {
    switchTo: "b",
  });
});
check("a table with no saved view renders as a grid: Grid stays, others create", () => {
  assert.deepEqual(decideOpenAs({ kind: "grid", views: [], activeViewId: null, canWrite: true }), { stay: true });
  assert.ok(decideOpenAs({ kind: "list", views: [], activeViewId: null, canWrite: true }).create);
});
check("from a form view, Grid opens the grid view — the form is not re-laid-out", () => {
  assert.deepEqual(decideOpenAs({ kind: "grid", views: [form, grid], activeViewId: "f", canWrite: true }), {
    switchTo: "g",
  });
});

console.log("one vocabulary, one list");
check("kanban ↔ board is the only rename; every other layout is its own mode", () => {
  assert.equal(modeOfLayout("kanban"), "board");
  assert.equal(layoutOfMode("board"), "kanban");
  for (const kind of DATA_LAYOUT_OPTIONS) assert.equal(layoutOfMode(modeOfLayout(kind)), kind);
});
check("form and split are not on the strip (still in the view menu)", () => {
  assert.equal(layoutOfMode("form"), null);
  assert.equal(layoutOfMode("split"), null);
});
check("every layout the switcher offers has a renderer the route accepts", () => {
  for (const kind of DATA_LAYOUT_OPTIONS) {
    assert.ok(IMPLEMENTED_DATA_VIEW_MODES.includes(modeOfLayout(kind)), kind);
  }
});
check("the views route reads the shared list and creates in the asked mode", () => {
  const route = readFileSync("app/api/content/data/[id]/views/route.ts", "utf8");
  assert.ok(route.includes("const IMPLEMENTED_VIEW_MODES = IMPLEMENTED_DATA_VIEW_MODES;"));
  assert.equal(/const IMPLEMENTED_VIEW_MODES = \[/.test(route), false, "a private copy of the list is back");
  assert.ok(/mode,\s*\n\s*access: "collaborative"/.test(route), "POST no longer creates in the requested mode");
});
check("the viewer renders both new layouts", () => {
  const viewer = readFileSync("components/content/data/DataTableViewer.tsx", "utf8");
  assert.ok(viewer.includes('state.view?.mode === "dashboard"'));
  assert.ok(viewer.includes('state.view?.mode === "canvas"'));
});

console.log("kanban lanes — option order, a placeable no-value lane, hidden per view");
const N = NO_VALUE_ENTRY;
check("no-value lane: absent = last, null = first, an id = right after it", () => {
  assert.deepEqual(withNoValueEntry(["a", "b", "c"], undefined), ["a", "b", "c", N]);
  assert.deepEqual(withNoValueEntry(["a", "b", "c"], null), [N, "a", "b", "c"]);
  assert.deepEqual(withNoValueEntry(["a", "b", "c"], "a"), ["a", N, "b", "c"]);
});
check("an anchor that no longer exists falls back to last (never vanishes)", () => {
  assert.deepEqual(withNoValueEntry(["a", "b"], "gone"), ["a", "b", N]);
});
check("split is the inverse of place, for every position", () => {
  for (const after of [undefined, null, "a", "b"] as const) {
    const combined = withNoValueEntry(["a", "b", "c"], after);
    const back = splitNoValueEntry(combined);
    assert.deepEqual(back.optionIds, ["a", "b", "c"]);
    assert.equal(back.noValueAfter, after);
  }
  // Placeholder last is stored as ABSENT (the default), not as "after c".
  assert.equal(splitNoValueEntry(["a", "b", "c", N]).noValueAfter, undefined);
});
check("moving the placeholder or an option in the combined list", () => {
  const combined = withNoValueEntry(["a", "b", "c"], undefined); // a b c N
  assert.deepEqual(splitNoValueEntry(moveEntry(combined, 3, 0)), { optionIds: ["a", "b", "c"], noValueAfter: null });
  assert.deepEqual(splitNoValueEntry(moveEntry(combined, 0, 2)), { optionIds: ["b", "c", "a"], noValueAfter: undefined });
  assert.deepEqual(moveEntry(combined, 0, 9), combined, "out of range is a no-op");
});
check("the board's lane order uses the board's lane id for the placeholder", () => {
  assert.deepEqual(boardLaneOrder(["a", "b"], "a"), ["a", NO_VALUE_LANE, "b"]);
  const board = readFileSync("components/content/data/DataBoardView.tsx", "utf8");
  assert.ok(board.includes("const UNGROUPED = NO_VALUE_LANE;"), "board's ungrouped id drifted from NO_VALUE_LANE");
  assert.ok(board.includes("boardLaneOrder("), "board no longer orders lanes by the shared rule");
});
check("hiding toggles a lane in the view's list, never duplicates", () => {
  assert.deepEqual(toggleHiddenLane(undefined, "a"), ["a"]);
  assert.deepEqual(toggleHiddenLane(["a"], "a"), []);
  assert.deepEqual(toggleHiddenLane(["a"], NO_VALUE_LANE), ["a", NO_VALUE_LANE]);
});
check("the column editor popover stops its events at its own edge", () => {
  // Without it, holding an option's grip triggered the HEADER's hold, a drag
  // started its column reorder, and a drop could move the column.
  const menu = readFileSync("components/content/data/DataColumnMenu.tsx", "utf8");
  assert.ok(menu.includes("<div {...POPOVER_BOUNDARY}>"));
  for (const ev of ["onPointerDown", "onDragStart", "onDrop", "onClick", "onContextMenu"]) {
    assert.ok(new RegExp(`${ev}: stopAtPopover`).test(menu), ev);
  }
});

console.log("card fields — the view's choice, or automatic");
const cols = [
  { id: "t", isPrimary: true },
  { id: "a" },
  { id: "b" },
  { id: "gone", deletedAt: "2026-12-01" },
  { id: "g" },
];
check("automatic: every non-title field is a candidate, the first N with a value show", () => {
  const plan = planCardFields(cols, undefined, AUTO_CARD_FIELDS.board);
  assert.deepEqual(plan.columns.map((c) => c.id), ["a", "b", "g"]);
  assert.equal(plan.limit, 2);
  assert.equal(plan.chosen, false);
});
check("chosen: exactly those, in that order, no cap; deleted or unknown ids drop out", () => {
  const plan = planCardFields(cols, ["g", "gone", "nope", "a"], AUTO_CARD_FIELDS.board);
  assert.deepEqual(plan.columns.map((c) => c.id), ["g", "a"]);
  assert.equal(plan.limit, Number.POSITIVE_INFINITY);
  assert.equal(plan.chosen, true);
});
check("the title never appears as a field, even if chosen", () => {
  assert.deepEqual(planCardFields(cols, ["t", "b"], 2).columns.map((c) => c.id), ["b"]);
});
check("a board's grouping column is the lane, not a card field", () => {
  assert.deepEqual(planCardFields(cols, undefined, 2, ["a"]).columns.map((c) => c.id), ["b", "g"]);
  assert.deepEqual(planCardFields(cols, ["a", "b"], 2, ["a"]).columns.map((c) => c.id), ["b"]);
});
check("an empty choice is a real choice (title only), not automatic", () => {
  const plan = planCardFields(cols, [], 2);
  assert.deepEqual(plan.columns, []);
  assert.equal(plan.chosen, true);
});
check("board grouping: chosen if groupable, else first Status, then Select; checkbox only when chosen", () => {
  const cs = [
    { id: "chk", type: "checkbox" },
    { id: "sel", type: "select" },
    { id: "st", type: "status" },
    { id: "txt", type: "text" },
  ];
  assert.equal(resolveBoardGroupColumn(cs, null)?.id, "st");
  assert.equal(resolveBoardGroupColumn(cs, "sel")?.id, "sel");
  assert.equal(resolveBoardGroupColumn(cs, "chk")?.id, "chk");
  assert.equal(resolveBoardGroupColumn(cs, "txt")?.id, "st", "an ungroupable choice falls back");
  assert.equal(resolveBoardGroupColumn([{ id: "x", type: "text" }], null), null);
  const panel = readFileSync("components/content/data/DataLayoutSettings.tsx", "utf8");
  const board = readFileSync("components/content/data/DataBoardView.tsx", "utf8");
  assert.ok(panel.includes("resolveBoardGroupColumn(") && board.includes("resolveBoardGroupColumn("));
});
check("all three card renderers read the shared plan", () => {
  for (const f of ["DataBoardView", "DataGalleryView", "DataDashboardView"]) {
    const src = readFileSync(`components/content/data/${f}.tsx`, "utf8");
    assert.ok(src.includes("planCardFields("), f);
  }
});

console.log("drag-to-reorder lands by insertion slot (use-list-reorder.ts)");
check("a slot is 'before row n'; moving down subtracts the row being lifted", () => {
  // 4 rows; slot 4 = after the last.
  assert.equal(finalIndexForSlot(3, 0), 0, "last → top");
  assert.equal(finalIndexForSlot(0, 4), 3, "first → end (released past the last row)");
  assert.equal(finalIndexForSlot(1, 3), 2, "down by one");
  assert.equal(finalIndexForSlot(2, 2), 2, "its own slot is a no-op");
  assert.equal(finalIndexForSlot(2, 3), 2, "the slot just below itself is a no-op too");
});
check("the whole list is the drop zone, not just its rows", () => {
  const menu = readFileSync("components/content/data/DataColumnMenu.tsx", "utf8");
  const panel = readFileSync("components/content/data/DataLayoutSettings.tsx", "utf8");
  assert.ok(menu.includes("{...optionReorder.listProps}"), "options editor");
  assert.ok(panel.includes("{...reorder.listProps}"), "card fields");
  // The per-row drop handlers that missed the ends must not come back.
  assert.equal(/onDrop=\{\(e\) => \{\s*e\.preventDefault\(\);\s*if \(dragOptionIndex/.test(menu), false);
});

console.log(`\ndata:view-layouts:check passed (${checks} checks)`);
