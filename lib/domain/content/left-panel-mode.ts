/**
 * Left panel mode — the ONE answer to "is the left pane open?"
 *
 * Two sources used to answer it: `left-panel-collapse` (the rail/full mode that
 * drives every real surface) and `panel-store.leftSidebarVisible` (a vestigial
 * flag nothing ever toggled). Mobile also answered by WRITING the persisted
 * mode from render-time effects, so narrowing a desktop window clobbered the
 * user's saved preference — the same ghost-writer shape the layout-intent plan
 * (LAYOUT-INTENT-PROJECTION-PLAN.md) removed from workspaces.
 *
 * Now there is one stored fact — the user's standing preference (`mode`) — and
 * everything else is a PROJECTION over it. Nothing but an explicit user action
 * writes the preference; viewport and URL only change what is drawn.
 *
 * Pure, no imports: pinned by `pnpm left-panel:arrival:check`.
 */

/** `hidden` = collapsed to the 48px icon rail; `full` = the whole sidebar. */
export type PanelMode = "hidden" | "full";

export interface LeftPanelModeInput {
  /** The user's persisted standing preference. */
  mode: PanelMode;
  /** The user has toggled/opened the pane since this page loaded. */
  settled: boolean;
  /** This page load was opened from a URL naming content (url-arrival.ts). */
  urlArrival: boolean;
  /** Single-pane mobile layout: the left sidebar is a slide-over drawer. */
  mobileLayout: boolean;
}

export function resolveLeftPanelMode(input: LeftPanelModeInput): PanelMode {
  // A drawer has no rail — a "hidden" drawer is a hollow shell. Always full;
  // whether the drawer is open is the mobile UI store's business.
  if (input.mobileLayout) return "full";
  // Opened from a link: content first, chrome out of the way — until the user
  // says otherwise. Their saved preference is untouched, so the next plain
  // visit comes back as they left it.
  if (input.urlArrival && !input.settled) return "hidden";
  return input.mode;
}
