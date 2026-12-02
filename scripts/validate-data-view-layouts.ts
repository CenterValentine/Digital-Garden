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
import { readFileSync } from "node:fs";
import {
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

console.log(`\ndata:view-layouts:check passed (${checks} checks)`);
