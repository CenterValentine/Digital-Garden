/**
 * Right Sidebar State Store
 *
 * Persists the active right-sidebar tab per content id so switching tabs or
 * temporarily leaving the content view restores the correct sidebar surface.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type RightSidebarTab =
  | "backlinks"
  | "outline"
  | "tags"
  | "chat"
  | "properties"
  | "publish"
  | "studio"
  | "context"
  // Comment threads on a note (components/content/comments/CommentsTab.tsx).
  | "comments"
  | "database"
  // What the model sees — the context ledger for an open chat.
  | "modelContext"
  // A file produced from a document template: edit its values, re-render.
  | "templateFields"
  // The panel an extension's content viewer claims (the reader's Book tab).
  | "extension"
  // The left view's own panel (the calendar inspector). Its own tab, so an
  // open book can't hide it.
  | "view";

// Context leads the rail; "backlinks"/"outline"/"tags"/"publish" remain in the union
// only so persisted per-content values from before they joined the Context tab still
// parse — resolveRightSidebarTab falls them back to an available tab.
export const DEFAULT_RIGHT_SIDEBAR_TAB: RightSidebarTab = "context";

interface RightSidebarState {
  activeTabByContentId: Record<string, RightSidebarTab>;
  /**
   * The tab the user last CHOSE, on any content (owner, 2026-10-08): content
   * with no tab of its own opens on this rail instead of the first one, so
   * moving through notes keeps you in the panel you were working in. Set only
   * by an explicit tab click (`recordEngagedTab`), never by programmatic
   * opens or the live Properties override.
   */
  lastEngagedTab: RightSidebarTab | null;
  /**
   * The left view's own panel (an extension's `rightSidebarPanel`) is showing.
   * A live override like Properties: never persisted, and it leaves the
   * content's saved tab alone.
   */
  viewPanelOpen: boolean;
  setViewPanelOpen: (open: boolean) => void;
  setActiveTab: (contentId: string, tab: RightSidebarTab) => void;
  recordEngagedTab: (tab: RightSidebarTab) => void;
  clearContentState: (contentId: string) => void;
}

/** Tabs that describe a moment, not a place to return to. */
const NOT_A_DEFAULT: ReadonlySet<RightSidebarTab> = new Set(["properties"]);

/**
 * The tab to show: the content's own saved tab, else the rail the user last
 * engaged with, else the first available — each only if this content offers it.
 */
export function defaultRightSidebarTab(
  savedTab: RightSidebarTab | null | undefined,
  lastEngagedTab: RightSidebarTab | null | undefined,
  availableTabs: RightSidebarTab[]
): RightSidebarTab {
  if (savedTab) return resolveRightSidebarTab(savedTab, availableTabs);
  return resolveRightSidebarTab(lastEngagedTab, availableTabs);
}

export function resolveRightSidebarTab(
  savedTab: RightSidebarTab | null | undefined,
  availableTabs: RightSidebarTab[]
): RightSidebarTab {
  const fallback = availableTabs[0] ?? DEFAULT_RIGHT_SIDEBAR_TAB;

  // Publish and Outline moved into the Context tab (2026-12-28); saved choices still name them.
  if (savedTab === "publish" || savedTab === "outline") savedTab = "context";

  if (!savedTab) {
    return fallback;
  }

  if (availableTabs.length > 0 && !availableTabs.includes(savedTab)) {
    return fallback;
  }

  return savedTab;
}

export const useRightSidebarStateStore = create<RightSidebarState>()(
  persist(
    (set) => ({
      activeTabByContentId: {},
      lastEngagedTab: null,
      viewPanelOpen: false,
      setViewPanelOpen: (viewPanelOpen) => set({ viewPanelOpen }),

      setActiveTab: (contentId, tab) =>
        set((state) => ({
          activeTabByContentId: {
            ...state.activeTabByContentId,
            [contentId]: tab,
          },
        })),

      recordEngagedTab: (tab) =>
        set((state) =>
          NOT_A_DEFAULT.has(tab) || state.lastEngagedTab === tab ? state : { lastEngagedTab: tab }
        ),

      clearContentState: (contentId) =>
        set((state) => {
          const nextState = { ...state.activeTabByContentId };
          delete nextState[contentId];
          return { activeTabByContentId: nextState };
        }),
    }),
    {
      name: "right-sidebar-state",
      version: 1,
      partialize: ({ activeTabByContentId, lastEngagedTab }) => ({ activeTabByContentId, lastEngagedTab }),
      // Deferred hydration: the right sidebar's active-tab-per-content
      // mapping affects an inert sidebar that isn't load-bearing on
      // first paint. Defaults to "backlinks" tab on cold render; real
      // last-active tab loads after FCP via
      // lib/features/stores/deferred-store-hydrator.tsx.
      skipHydration: true,
    }
  )
);
