/**
 * Tab drag store.
 *
 * Bridges a tab-strip drag to drop targets outside the pane subtree (the
 * workplaces affordance in the shell nav). The strip's own targets read the
 * dragged id from MainPanelWorkspace's local state, which nothing else can
 * see, and `dataTransfer.getData()` is empty during `dragover` by spec — so
 * a remote target could not even tell a tab drag from a workspace-reorder
 * drag while hovering. Same pattern as `tree-drag-store`: the source records
 * itself on drag-start, clears on drag-end; targets read it on hover/drop.
 */

import { create } from "zustand";
import type { WorkspacePaneId } from "./content-store";

/** Custom mime set alongside `text/plain` so `dataTransfer.types` can discriminate. */
export const TAB_DRAG_MIME = "application/x-dg-tab";

export interface DraggingTab {
  id: string;
  contentId: string;
  title: string;
  contentType: string | null;
  /** Pane the tab left — the placement hint a move carries. */
  paneId: WorkspacePaneId;
  /**
   * Every tab this drag carries, THIS ONE INCLUDED, in strip order. Set only
   * when the dragged tab was part of a multi-tab selection
   * (state/tab-selection-store.ts); absent means the drag is just this tab.
   */
  group?: DraggingTab[];
}

/** The tabs a drag carries: its selection, or just itself. */
export function tabsInDrag(tab: DraggingTab): DraggingTab[] {
  return tab.group && tab.group.length > 0 ? tab.group : [tab];
}

interface TabDragState {
  draggingTab: DraggingTab | null;
  setDraggingTab: (tab: DraggingTab | null) => void;
}

export const useTabDragStore = create<TabDragState>((set) => ({
  draggingTab: null,
  setDraggingTab: (tab) => set({ draggingTab: tab }),
}));
