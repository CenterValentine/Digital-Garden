/**
 * The workspace's layout URL, and the rule for choosing one (MCP-LAYOUT-LINKS).
 *
 * The web workspace already restores itself from its address
 * (components/content/MainPanelWorkspace.tsx reads it, state/content-store.ts
 * writes it as you work):
 *
 *   /content?content=<id>                         open one item
 *   &layout=dual-vertical                         two panes SIDE BY SIDE
 *   &layout=dual-horizontal                       two panes STACKED (one above the other)
 *   &layout=quad                                  four panes
 *   &tabs_top_left=<id>,<id>                      the tabs of each pane, in order
 *   &tabs_top_right= / tabs_bottom_left= / tabs_bottom_right=
 *   &pane=top-right                               which pane has focus (default top-left)
 *   (no layout)                                   one pane
 *   &workspace=<uuid>|main                        WHICH workspace (or workbench) it opens in;
 *                                                 Main when absent or no longer there
 *   &arrange=1                                    "this is a link": REQUIRED for the layout (and
 *                                                 the workspace) to apply over the person's saved
 *                                                 workspace (lib/domain/workspaces/deep-link-layout.ts)
 *
 * An AI that hands a person several related items should give ONE link that opens
 * them arranged, not N links to click. This module is the single place that knows
 * the grammar and the default rule, so the MCP tool never hand-assembles query
 * strings and the model is never asked to.
 *
 * Names are the app's, not geometry words, so "vertical" can't be misread:
 * `dual-vertical` has a vertical DIVIDER (panes side by side).
 *
 * Pure: no store, no Prisma. `pnpm open-link:check` runs every branch.
 */

import type { ArrangementPreference } from "./open-link-preferences";
import { MAIN_WORKSPACE_REF, normalizeContentId, normalizeWorkspaceRef } from "./open-link";
import { ARRANGE_PARAM } from "@/lib/domain/workspaces/deep-link-layout";

export type LayoutMode = "single" | "dual-vertical" | "dual-horizontal" | "quad";
export type PaneName = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/** What a person (or the AI, on their words) can ask for in the conversation. */
export const ARRANGE_HINTS = ["side-by-side", "stacked", "tabs"] as const;
export type ArrangeHint = (typeof ARRANGE_HINTS)[number];

/** Panes each layout shows, in the order items fill them. Mirrors LAYOUT_VISIBLE_PANES. */
export const LAYOUT_PANES: Record<LayoutMode, PaneName[]> = {
  single: ["top-left"],
  "dual-vertical": ["top-left", "top-right"],
  "dual-horizontal": ["top-left", "bottom-left"],
  quad: ["top-left", "top-right", "bottom-left", "bottom-right"],
};

/** The app reads `tabs_<pane with underscores>`: tabs_top_left, … */
export function tabsParamFor(pane: PaneName): string {
  return `tabs_${pane.replace(/-/g, "_")}`;
}

/** At most this many items in one link; past it the AI should open a folder instead. */
export const MAX_LAYOUT_ITEMS = 12;
/** "Fewer than 4": under the default rule, this many items or more become tabs. */
export const TABS_FROM = 4;
/** The most panes any layout has. */
export const MAX_PANES = 4;

export interface LayoutPlan {
  layout: LayoutMode;
  /** True when every item is a tab of the one pane (layout "single", 2+ items). */
  tabs: boolean;
  /** Why this arrangement: shown to the model so it can say so. */
  reason: "one" | "preference" | "asked" | "too-many" | "fewer-than-four";
}

/**
 * Choose the arrangement for `count` items.
 *
 * Order of authority: what the person asked for in the conversation (`hint`),
 * then their saved preference, then the default rule. Two limits no preference
 * can override: one item is just one pane, and more items than panes can only
 * be tabs.
 *
 *   hint tabs / preference tabs        one pane of tabs
 *   hint side-by-side                  2 → dual-vertical, 3–4 → quad
 *   hint stacked                       2 → dual-horizontal, 3–4 → quad
 *   preference split                   2 → dual-vertical, 3–4 → quad
 *   preference auto                    2–3 → panes (2 → dual-vertical, 3 → quad);
 *                                      4 or more → tabs   ("fewer than 4")
 */
export function planLayout(count: number, preference: ArrangementPreference, hint?: ArrangeHint | null): LayoutPlan {
  const n = Math.max(0, Math.floor(count));
  if (n <= 1) return { layout: "single", tabs: false, reason: "one" };
  if (n > MAX_PANES) return { layout: "single", tabs: true, reason: "too-many" };

  const asked = hint ?? null;
  if (asked === "tabs") return { layout: "single", tabs: true, reason: "asked" };
  if (asked === null && preference === "tabs") return { layout: "single", tabs: true, reason: "preference" };
  if (asked === null && preference === "auto" && n >= TABS_FROM) {
    return { layout: "single", tabs: true, reason: "fewer-than-four" };
  }

  const layout: LayoutMode = n === 2 ? (asked === "stacked" ? "dual-horizontal" : "dual-vertical") : "quad";
  return { layout, tabs: false, reason: asked ? "asked" : preference === "auto" ? "fewer-than-four" : "preference" };
}

/**
 * `/content?…` for these items under this plan. The first id is the one in
 * focus. Duplicates and non-UUIDs are dropped (a link to nothing is worse than
 * none); returns null when nothing valid remains.
 */
export function layoutPath(ids: readonly string[], plan: LayoutPlan, workspace: string | null = null): string | null {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of ids) {
    const id = normalizeContentId(raw);
    if (id && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
    if (clean.length >= MAX_LAYOUT_ITEMS) break;
  }
  if (clean.length === 0) return null;

  const params = new URLSearchParams();
  params.set("content", clean[0]);
  // Every link names its workspace (Main when none was given) and carries the
  // marker: without it the app treats the address as its own saved state, and
  // keeps the saved workspace's tabs, not the link's.
  params.set("workspace", normalizeWorkspaceRef(workspace) ?? MAIN_WORKSPACE_REF);
  params.set(ARRANGE_PARAM, "1");
  if (clean.length === 1) return `/content?${params.toString()}`;

  if (plan.tabs || plan.layout === "single") {
    params.set(tabsParamFor("top-left"), clean.join(","));
    return `/content?${params.toString()}`;
  }

  params.set("layout", plan.layout);
  const panes = LAYOUT_PANES[plan.layout];
  panes.forEach((pane, index) => {
    const id = clean[index];
    if (id) params.set(tabsParamFor(pane), id);
  });
  // A plan for fewer panes than items never reaches here (planLayout caps at the
  // pane count), but a caller-built plan might: the overflow rides as tabs in the
  // last pane rather than being dropped.
  const overflow = clean.slice(panes.length);
  if (overflow.length > 0) {
    const last = panes[panes.length - 1];
    params.set(tabsParamFor(last), [clean[panes.length - 1], ...overflow].join(","));
  }
  return `/content?${params.toString()}`;
}

/** Absolute URL on `origin` (a public origin such as `https://thinketh.is`). */
export function layoutUrl(origin: string, ids: readonly string[], plan: LayoutPlan, workspace: string | null = null): string | null {
  const path = layoutPath(ids, plan, workspace);
  return path ? new URL(path, origin).toString() : null;
}

/** One plain sentence saying what the link does, for the model to pass on. */
export function describeLayout(plan: LayoutPlan, count: number): string {
  if (plan.layout === "single" && !plan.tabs) return "opens it in the workspace";
  if (plan.tabs) return `opens all ${count} as tabs in one pane`;
  switch (plan.layout) {
    case "dual-vertical":
      return `opens ${count} items side by side`;
    case "dual-horizontal":
      return `opens ${count} items stacked, one above the other`;
    default:
      return `opens ${count} items in a grid of panes`;
  }
}
