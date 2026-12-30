/**
 * Which view the Context tab shows. A store, not component state, so a menu
 * elsewhere can ask for one before the tab is on screen. Not persisted.
 */

import { create } from "zustand";
import { revealRightSidebarTab } from "@/lib/features/content/reveal-right-sidebar";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";

export type ContextSubTab = "overview" | "links" | "tags" | "ai" | "publish" | "chat";

interface ContextRailState {
  chosen: ContextSubTab | null;
  choose: (subTab: ContextSubTab) => void;
}

export const useContextRailStore = create<ContextRailState>()((set) => ({
  chosen: null,
  choose: (chosen) => {
    // A pending "Written by" request would win over this choice.
    useChatProvenanceStore.getState().dismissDetails();
    set({ chosen });
  },
}));

/** Show one view of a content's Context tab, opening the sidebar if needed. */
export function revealContextSubTab(contentId: string, subTab: ContextSubTab): void {
  useContextRailStore.getState().choose(subTab);
  revealRightSidebarTab(contentId, "context");
}
