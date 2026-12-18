/**
 * Tab selection store: the tabs a person has picked in ONE pane's strip so a
 * drag (or the touch-device move row) carries all of them.
 *
 *   ⌘/Ctrl-click   toggle one tab in or out (the active tab counts as already
 *                  picked, so click A then ⌘-click B gathers both)
 *   Shift-click    select the run from the last-clicked tab to this one
 *   plain click    clears (and activates, as it always did)
 *
 * Deliberately not persisted and deliberately one pane at a time: a selection
 * spread over panes has no sensible order, and a stale one surviving a reload
 * would make a plain drag move tabs the person forgot they had picked.
 *
 * The range maths is pure and exported (`selectRange`) so `pnpm
 * tab-selection:check` can run every branch without React.
 */

import { create } from "zustand";
import type { WorkspacePaneId } from "./content-store";

/** Tab ids from `anchorId` to `targetId` inclusive, in strip order. */
export function selectRange(
  orderedTabIds: readonly string[],
  anchorId: string | null,
  targetId: string,
): string[] {
  const to = orderedTabIds.indexOf(targetId);
  if (to < 0) return [];
  const from = anchorId === null ? -1 : orderedTabIds.indexOf(anchorId);
  // No usable anchor: the range is just the target.
  if (from < 0) return [targetId];
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return orderedTabIds.slice(lo, hi + 1);
}

interface TabSelectionState {
  paneId: WorkspacePaneId | null;
  tabIds: string[];
  /** The last tab clicked: where a Shift-click range starts. */
  anchorId: string | null;
  /**
   * ⌘/Ctrl-click. Switching panes starts a fresh selection. `seedId` (the pane's
   * active tab) joins a selection that is still empty, as the tab you are on is
   * part of what you are gathering.
   */
  toggle: (paneId: WorkspacePaneId, tabId: string, seedId?: string | null) => void;
  /** Shift-click: replaces the selection with the run anchor → target. */
  range: (
    paneId: WorkspacePaneId,
    orderedTabIds: readonly string[],
    targetId: string,
    fallbackAnchorId?: string | null,
  ) => void;
  clear: () => void;
}

export const useTabSelectionStore = create<TabSelectionState>((set, get) => ({
  paneId: null,
  tabIds: [],
  anchorId: null,
  toggle: (paneId, tabId, seedId = null) => {
    const state = get();
    const own = state.paneId === paneId ? state.tabIds : [];
    const base = own.length === 0 && seedId !== null && seedId !== tabId ? [seedId] : own;
    const tabIds = base.includes(tabId)
      ? base.filter((id) => id !== tabId)
      : [...base, tabId];
    set({ paneId: tabIds.length > 0 ? paneId : null, tabIds, anchorId: tabId });
  },
  range: (paneId, orderedTabIds, targetId, fallbackAnchorId = null) => {
    const state = get();
    const anchor =
      state.paneId === paneId && state.anchorId !== null
        ? state.anchorId
        : fallbackAnchorId;
    const tabIds = selectRange(orderedTabIds, anchor, targetId);
    set({ paneId: tabIds.length > 0 ? paneId : null, tabIds, anchorId: anchor ?? targetId });
  },
  clear: () => {
    if (get().tabIds.length === 0 && get().anchorId === null) return;
    set({ paneId: null, tabIds: [], anchorId: null });
  },
}));
