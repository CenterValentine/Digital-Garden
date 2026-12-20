/**
 * What a cold-start deep link asked for beyond its one item: a layout, and tabs
 * in particular panes (`/content?content=A&layout=dual-vertical&tabs_top_left=A&tabs_top_right=B`).
 *
 * Why this exists. The workspace restores from its address twice on a cold start:
 * first from the URL (MainPanelWorkspace — layout, pane tabs, all of it), then
 * from the SAVED workspace on the server (`loadWorkspaces` → `restoreContentWorkspace`),
 * which rebuilds every pane and replaces the layout with the saved one. The saved
 * workspace has to win, because it is the person's own arrangement and the URL of
 * a pasted link is not. But it also wiped out the one case a link SHOULD win: a link
 * that asks to arrange things ("these two side by side"). Until now only the one
 * selected item was carried across that restore, so every `layout=` and `tabs_*`
 * came back as a single pane.
 *
 * So `loadWorkspaces` captures this intent BEFORE the saved workspace is applied and
 * re-applies it AFTER, through the same open path a click uses, and the result is
 * saved like any other change. The person's other tabs are left exactly where the
 * saved workspace put them: the link adds its items and arranges the panes; it
 * never closes anything.
 *
 * THE MARKER. A stale URL looks exactly like an arranged link: the app writes
 * `layout=` and `tabs_*` into its own address on every change, so a bookmark, a
 * pasted address or an expired workspace's URL carries both. Carrying those over
 * would publish another workspace's tabs into the one that opens, the owner's
 * bug 2 (`pnpm workspace:cold-load:smoke` pins it). So only a link that SAYS it
 * wants arranging — `arrange=1`, which the app never writes — is carried. Links
 * built by `garden_open` with `alongside` add it; nothing else does.
 *
 * Pure: types only from the store, so `pnpm open-link:check` runs every branch.
 */

/** The query parameter that marks a link as asking to be arranged. */
export const ARRANGE_PARAM = "arrange";

/**
 * The workspace a LINK means, among the user's active workspaces and workbenches
 * (`ids` are as the app lists them): the one it names, else Main. A link never
 * fails over where it opens: a missing, archived or expired workspace is Main, and
 * no Main at all is null (the caller keeps whatever it would have chosen).
 */
export function pickLinkWorkspaceId(
  workspaces: ReadonlyArray<{ id: string; isMain?: boolean }>,
  requested: string | null | undefined,
): string | null {
  const wanted = typeof requested === "string" ? requested.trim().toLowerCase() : "";
  const named = wanted ? workspaces.find((workspace) => workspace.id.toLowerCase() === wanted) : undefined;
  if (named) return named.id;
  return workspaces.find((workspace) => workspace.isMain)?.id ?? null;
}

/** `search` without the marker: what the address becomes once the link is consumed. */
export function searchWithoutMarker(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(ARRANGE_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** True when `search` (a `location.search`) carries the arrange marker. */
export function urlAsksToArrange(search: string | null | undefined): boolean {
  if (!search) return false;
  try {
    return new URLSearchParams(search).get(ARRANGE_PARAM) === "1";
  } catch {
    return false;
  }
}

import type { WorkspaceLayoutMode, WorkspacePaneId } from "@/state/content-store";

/** Pane order the opens are issued in. Mirrors the store's WORKSPACE_PANE_IDS. */
export const DEEP_LINK_PANE_ORDER: WorkspacePaneId[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

export interface DeepLinkOpen {
  contentId: string;
  paneId: WorkspacePaneId;
  /** True for exactly one open (the link's own `content=`), issued last so focus ends there. */
  focus: boolean;
}

export interface DeepLinkLayoutIntent {
  layoutMode: WorkspaceLayoutMode;
  opens: DeepLinkOpen[];
}

/** Optimistic placeholders for unsaved content: never a real item, never re-opened. */
function isRealId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && !id.startsWith("temp-");
}

/**
 * The intent, or null when the link asked for nothing beyond the one item
 * (a plain `/content?content=<id>`, which the existing deep-link path already handles).
 *
 * `paneContentIds` is what the URL restore put in each VISIBLE pane, in tab order.
 * `focusContentId` is the link's own `content=`: it is opened last and takes focus,
 * wherever it sits; every other open leaves focus alone.
 */
export function deepLinkLayoutIntent(input: {
  layoutMode: WorkspaceLayoutMode;
  paneContentIds: Partial<Record<WorkspacePaneId, string[]>>;
  focusContentId: string | null;
}): DeepLinkLayoutIntent | null {
  const seen = new Set<string>();
  const opens: DeepLinkOpen[] = [];
  for (const paneId of DEEP_LINK_PANE_ORDER) {
    for (const contentId of input.paneContentIds[paneId] ?? []) {
      if (!isRealId(contentId) || seen.has(contentId)) continue;
      seen.add(contentId);
      opens.push({ contentId, paneId, focus: false });
    }
  }
  // Nothing beyond one item and no layout: not an arranged link.
  if (input.layoutMode === "single" && opens.length <= 1) return null;
  if (opens.length === 0) return null;

  // The focused item last, so the pane the person lands in is the link's own.
  const focusIndex = opens.findIndex((o) => o.contentId === input.focusContentId);
  const ordered =
    focusIndex >= 0
      ? [...opens.slice(0, focusIndex), ...opens.slice(focusIndex + 1), { ...opens[focusIndex], focus: true }]
      : opens;
  return { layoutMode: input.layoutMode, opens: ordered };
}
