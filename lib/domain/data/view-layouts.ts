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

// ── Card fields (Kanban, Gallery, Dashboard) ─────────────────────────────

/** How many non-empty fields a card shows when the view hasn't chosen. */
export const AUTO_CARD_FIELDS: Readonly<Record<"board" | "gallery" | "dashboard", number>> = {
  board: 2,
  gallery: 2,
  dashboard: 4,
};

export interface CardFieldPlan<C> {
  /** Candidate columns, in display order. */
  columns: C[];
  /** How many NON-EMPTY values a card shows from them. */
  limit: number;
  /** True when the view chose its fields (`config.cardFields`). */
  chosen: boolean;
}

/**
 * Which fields a card shows (owner, 2026-12-02: card layout lives in the
 * View as panel). The title is always the card's heading, so the primary
 * column is never a "field".
 *
 *  - The view chose (`cardFields`): exactly those, in that order — a
 *    removed or deleted column drops out silently; every chosen field with
 *    a value is shown.
 *  - Automatic (absent): the first `autoCount` non-empty fields, in column
 *    order — what the cards always did.
 *
 * `exclude` drops columns the layout already shows another way (a board's
 * grouping column is the lane, not a line on every card).
 */
export function planCardFields<C extends { id: string; isPrimary?: boolean; deletedAt?: unknown }>(
  columns: readonly C[],
  cardFields: readonly string[] | undefined,
  autoCount: number,
  exclude: readonly string[] = []
): CardFieldPlan<C> {
  const eligible = columns.filter((c) => !c.isPrimary && !c.deletedAt && !exclude.includes(c.id));
  if (!cardFields) return { columns: eligible, limit: autoCount, chosen: false };
  const byId = new Map(eligible.map((c) => [c.id, c]));
  const picked = cardFields.map((id) => byId.get(id)).filter((c): c is C => Boolean(c));
  return { columns: picked, limit: Number.POSITIVE_INFINITY, chosen: true };
}
