/**
 * Right Sidebar - Metadata and AI Chat (Client Component Wrapper)
 *
 * Manages shared state between header tabs and content display.
 * Follows same pattern as LeftSidebar for architectural consistency.
 */

"use client";

import { useMemo, useState } from "react";
import { RightSidebarHeader } from "./headers/RightSidebarHeader";
import { RightSidebarContent } from "./content/RightSidebarContent";
import { useContentReadiness } from "@/lib/features/content/load-readiness";
import { useContentStore } from "@/state/content-store";
import { useBlockStore } from "@/state/block-store";
import { queryTools } from "@/lib/domain/tools";
import type { ContentType } from "@/lib/domain/tools";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import {
  resolveExtensionVirtualContentType,
  useClaimedContentSidebarPanel,
  useExtensionRightSidebarPanel,
  useIsExtensionEnabled,
} from "@/lib/extensions/client-registry";
import {
  STUDIO_EXTENSION_ID,
  STUDIO_TAB_KEY,
} from "@/extensions/studio/manifest";
import {
  defaultRightSidebarTab,
  resolveRightSidebarTab,
  useRightSidebarStateStore,
} from "@/state/right-sidebar-state-store";
import type { RightSidebarTab } from "@/state/right-sidebar-state-store";
import { useDocxFillStore } from "@/state/docx-fill-store";

interface RightSidebarProps {
  /**
   * Tab keys to hide regardless of extension state. Pass a referentially-stable
   * array (a module constant) so the memo stays put.
   */
  excludeTabs?: string[];
  /**
   * Tab keys to render disabled (visible but dimmed + unresponsive) — the panel
   * embed does this for Studio.
   */
  disabledTabs?: string[];
  /**
   * Override the collapse toggle (the `>|` button). When set, the button calls
   * this instead of the shared right-panel-collapse store — the panel embed uses
   * it to keep its own, separate collapse state.
   */
  onToggleCollapse?: () => void;
}

export function RightSidebar({
  excludeTabs,
  disabledTabs,
  onToggleCollapse,
}: RightSidebarProps = {}) {
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const selectedContentType = useContentStore((state) => state.selectedContentType);
  const selectedBlockId = useBlockStore((s) => s.selectedBlockId);
  const activeView = useLeftPanelViewStore((state) => state.activeView);

  // The block a user explicitly dismissed the Properties override for (by
  // clicking another tab while it was selected). Lets an explicit tab choice
  // win over the live block→Properties override without persisting anything.
  const [dismissedBlockId, setDismissedBlockId] = useState<string | null>(null);

  const { rightPanelReady } = useContentReadiness();

  const savedTab = useRightSidebarStateStore((state) =>
    selectedContentId
      ? state.activeTabByContentId[selectedContentId] ?? null
      : null
  );
  const setActiveTab = useRightSidebarStateStore((state) => state.setActiveTab);
  const lastEngagedTab = useRightSidebarStateStore((state) => state.lastEngagedTab);
  const recordEngagedTab = useRightSidebarStateStore((state) => state.recordEngagedTab);

  const studioEnabled = useIsExtensionEnabled(STUDIO_EXTENSION_ID);
  // An extension viewer (e.g. the reader) can claim the sidebar for the
  // content it renders; its panel then leads the rail as the "extension" tab.
  const claimedPanel = useClaimedContentSidebarPanel(selectedContentId);
  // The left view's own panel (publishing's section details, the calendar
  // inspector). It joins the rail while that view is active.
  const hasViewPanel = Boolean(useExtensionRightSidebarPanel(activeView));
  const viewPanelOpen = useRightSidebarStateStore((state) => state.viewPanelOpen) && hasViewPanel;
  const setViewPanelOpen = useRightSidebarStateStore((state) => state.setViewPanelOpen);
  // Synthetic extension content (reader:library) is not a ContentNode: the
  // generic tabs (context, tags, chat…) would query ids that don't exist.
  const isVirtualContent = Boolean(
    selectedContentId && resolveExtensionVirtualContentType(selectedContentId)
  );
  // A file produced from a document template offers its fields for editing
  // and re-rendering (per-node flag, set when the payload loads).
  const isTemplateFill = useDocxFillStore((s) =>
    Boolean(selectedContentId && s.filled[selectedContentId]),
  );

  const availableTabs = useMemo(() => {
    if (isVirtualContent) {
      // No ContentNode behind it, so no context/tags/links tabs — but chat
      // works (unbound; the extension reports what's open via `aiContext`).
      const tabs: RightSidebarTab[] = claimedPanel || hasViewPanel ? ["extension"] : [];
      if (!excludeTabs?.includes("chat" as RightSidebarTab)) tabs.push("chat" as RightSidebarTab);
      return tabs;
    }
    const tabs = queryTools({
      surface: "sidebar-tab",
      contentType: (selectedContentType as ContentType) ?? undefined,
    })
      .map((tool) => tool.tabKey)
      .filter(Boolean)
      // Context stays regardless (its links/tags sub-tabs are core); only
      // the Studio tab follows extension enablement.
      .filter((tabKey) => studioEnabled || tabKey !== STUDIO_TAB_KEY)
      // Caller-requested exclusions (compact panel embed trims heavy tabs).
      .filter((tabKey) => !excludeTabs?.includes(tabKey as string)) as RightSidebarTab[];

    // Properties tab is available when a block is selected (injected by RightSidebarHeader)
    if (selectedBlockId && !tabs.includes("properties")) {
      tabs.push("properties");
    }
    if (isTemplateFill && !tabs.includes("templateFields")) {
      tabs.push("templateFields");
    }
    if (claimedPanel && !tabs.includes("extension")) {
      tabs.unshift("extension");
    } else if (hasViewPanel) {
      tabs.push("extension");
    }

    return tabs;
  }, [selectedContentType, selectedBlockId, studioEnabled, excludeTabs, claimedPanel, hasViewPanel, isVirtualContent, isTemplateFill]);

  // The saved tab is sacred: it ONLY changes via an explicit user action
  // (handleTabChange). Selecting a block shows the Properties panel as a LIVE,
  // never-persisted override — so an editor mount flickering a block selection
  // can no longer overwrite the user's saved tab (e.g. chat) and "stick" on a
  // fallback. Everything here resolves live; nothing writes to the store.
  const activeTab = useMemo(() => {
    if (viewPanelOpen && !claimedPanel) return "extension";
    if (
      selectedBlockId &&
      selectedBlockId !== dismissedBlockId &&
      availableTabs.includes("properties")
    ) {
      return "properties";
    }
    if (!savedTab && claimedPanel) {
      return resolveRightSidebarTab("extension", availableTabs);
    }
    // Content the user hasn't picked a tab for opens on the rail they last
    // engaged with (defaultRightSidebarTab), not on the first one.
    return defaultRightSidebarTab(savedTab, lastEngagedTab, availableTabs);
  }, [availableTabs, claimedPanel, dismissedBlockId, lastEngagedTab, savedTab, selectedBlockId, viewPanelOpen]);

  const handleTabChange = (tab: RightSidebarTab) => {
    // The view-driven extension tab isn't a per-content choice; a claimed
    // content panel is, so it persists like any other tab.
    setViewPanelOpen(tab === "extension" && !claimedPanel);
    if (tab === "extension" && !claimedPanel) return;
    if (!selectedContentId) return;
    // If the user picks a tab while a block is selected, their choice wins over
    // the live Properties override (until they select a different block).
    if (selectedBlockId) setDismissedBlockId(selectedBlockId);
    setActiveTab(selectedContentId, tab);
    recordEngagedTab(tab);
  };

  return (
    // view_screen's "right-sidebar" area (AI-VIEW-SCREEN-PLAN D12).
    <div className="flex h-full flex-col" data-capture-region="right-sidebar">
      {/* Header with tab buttons — non-interactive until the panel is ready
          so the user never clicks a tab that resolves to the wrong view. */}
      <RightSidebarHeader
        activeTab={activeTab}
        availableTabs={availableTabs}
        onTabChange={handleTabChange}
        disabled={!rightPanelReady}
        disabledTabs={disabledTabs}
        onToggleCollapse={onToggleCollapse}
      />

      {/* Preference loader until the persisted last-seen view is known
          (spec §3.4) — never render a guessed default that later corrects. */}
      {rightPanelReady ? (
        <RightSidebarContent activeTab={activeTab} />
      ) : (
        <RightSidebarLoader />
      )}
    </div>
  );
}

/** Skeleton shown in the right panel until its saved view resolves. */
function RightSidebarLoader() {
  return (
    <div className="flex-1 space-y-3 p-4" aria-busy="true" aria-label="Loading panel">
      <div className="h-4 w-2/3 animate-pulse rounded bg-white/5" />
      <div className="h-4 w-1/2 animate-pulse rounded bg-white/5" />
      <div className="h-24 w-full animate-pulse rounded bg-white/5" />
      <div className="h-4 w-3/4 animate-pulse rounded bg-white/5" />
    </div>
  );
}
