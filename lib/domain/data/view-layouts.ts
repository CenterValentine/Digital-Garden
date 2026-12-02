/**
 * "View as" for databases — what picking a layout does.
 *
 * A database's layouts ARE its saved views: picking Kanban opens a saved
 * view whose layout is board, and creates one (named "Kanban") the first
 * time. The view you were on is never re-laid-out — it may be the shared
 * Grid other people rely on (owner, 2026-12-02: "open as", not "change
 * this view").
 *
 * The switcher speaks the folder vocabulary (LayoutSwitcher's LayoutKind:
 * list / gallery / kanban / dashboard / canvas, plus grid for tables);
 * views store DataViewMode, where the kanban is called "board". This module
 * is the only translation between the two.
 *
 * Pure — no React, no fetch — so a gate can pin it.
 */

import type { DataView, DataViewMode } from "./types";

/** The switcher's vocabulary (mirrors components/content/views/LayoutSwitcher). */
export type DataLayoutKind = "grid" | "list" | "gallery" | "kanban" | "dashboard" | "canvas";

/** What the database switcher offers, in strip order. */
export const DATA_LAYOUT_OPTIONS: readonly DataLayoutKind[] = [
  "grid",
  "list",
  "gallery",
  "kanban",
  "dashboard",
  "canvas",
];

const MODE_OF_KIND: Record<DataLayoutKind, DataViewMode> = {
  grid: "grid",
  list: "list",
  gallery: "gallery",
  kanban: "board",
  dashboard: "dashboard",
  canvas: "canvas",
};

/** The view mode a layout pick opens. */
export function modeOfLayout(kind: DataLayoutKind): DataViewMode {
  return MODE_OF_KIND[kind];
}

/**
 * The switcher's highlight for a view's mode, or null for modes the strip
 * doesn't offer (form, split) — those stay reachable from the view menu.
 */
export function layoutOfMode(mode: DataViewMode | null | undefined): DataLayoutKind | null {
  if (!mode) return "grid"; // no saved view yet: the table renders as a grid
  const hit = (Object.keys(MODE_OF_KIND) as DataLayoutKind[]).find(
    (kind) => MODE_OF_KIND[kind] === mode
  );
  return hit ?? null;
}

/** The name a view created by "View as" gets. */
export function layoutViewName(kind: DataLayoutKind): string {
  return {
    grid: "Grid",
    list: "List",
    gallery: "Gallery",
    kanban: "Kanban",
    dashboard: "Dashboard",
    canvas: "Canvas",
  }[kind];
}

export interface OpenAsDecision {
  /** Already showing it: nothing to do. */
  stay?: boolean;
  /** Switch to this existing view. */
  switchTo?: string;
  /** Create a view in this mode (named `name`), then open it. */
  create?: { mode: DataViewMode; name: string };
  /** Can't: no such view and no write access. The reason, for a tooltip. */
  refused?: string;
}

/**
 * What picking `kind` does, given the views in tab order and the one on
 * screen. Prefers a view the user can see in tab order; never re-lays-out
 * the current view.
 */
export function decideOpenAs(args: {
  kind: DataLayoutKind;
  views: readonly Pick<DataView, "id" | "mode">[];
  activeViewId: string | null;
  canWrite: boolean;
}): OpenAsDecision {
  const { kind, views, activeViewId, canWrite } = args;
  const mode = modeOfLayout(kind);
  const active = views.find((v) => v.id === activeViewId) ?? null;
  // No saved view at all renders as a grid, so "grid" is already on screen.
  if (active ? active.mode === mode : mode === "grid") return { stay: true };
  const existing = views.find((v) => v.mode === mode);
  if (existing) return { switchTo: existing.id };
  if (!canWrite) {
    return { refused: `No ${layoutViewName(kind)} view yet — someone with edit access can add one` };
  }
  return { create: { mode, name: layoutViewName(kind) } };
}
