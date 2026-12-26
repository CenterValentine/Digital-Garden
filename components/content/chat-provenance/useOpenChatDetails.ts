"use client";

import { useCallback } from "react";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useRightSidebarStateStore } from "@/state/right-sidebar-state-store";

/**
 * "Details" from the chip, the menu and the toolbar popover all do the same
 * thing: show this note's "Written by" view in the right sidebar. That is where
 * supporting views for the open content live (owner rule, 2026-09-30), so the
 * chip never grows a panel of its own.
 *
 * Three steps, none of them new: uncollapse the sidebar, put this note on its
 * Context tab, and leave a one-shot request that the Context tab turns into the
 * "Written by" sub-tab (the request is dropped again as soon as the person
 * picks any other sub-tab, so the choice sticks).
 */
export function useOpenChatDetails(contentId: string | null | undefined): () => void {
  const setCollapsed = useRightPanelCollapseStore((state) => state.setCollapsed);
  const setActiveTab = useRightSidebarStateStore((state) => state.setActiveTab);
  const askForDetails = useChatProvenanceStore((state) => state.askForDetails);

  return useCallback(() => {
    if (!contentId) return;
    setCollapsed(false);
    setActiveTab(contentId, "context");
    askForDetails(contentId);
  }, [contentId, setCollapsed, setActiveTab, askForDetails]);
}
