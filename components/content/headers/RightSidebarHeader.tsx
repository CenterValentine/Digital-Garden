/**
 * Right Sidebar Header (Client Component)
 *
 * Tab navigation for switching between sidebar panels.
 * Reads tab definitions from the Tool Surfaces registry, filtered
 * by the current content type. Uses inline SVG for consistency
 * with LeftSidebarHeader pattern.
 *
 * Includes collapse toggle button for hiding/showing the panel.
 */

"use client";

import { useEffect, useRef } from "react";
import { PanelRightClose } from "lucide-react";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useContentStore } from "@/state/content-store";
import { useBlockStore } from "@/state/block-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { queryTools } from "@/lib/domain/tools";
import type { ToolDefinition, ContentType } from "@/lib/domain/tools";
import { getExtensionManifestForView } from "@/lib/extensions";
import {
  useClaimedContentSidebarPanel,
  useIsExtensionEnabled,
} from "@/lib/extensions/client-registry";
import {
  STUDIO_EXTENSION_ID,
  STUDIO_TAB_KEY,
} from "@/extensions/studio/manifest";
import type { RightSidebarTab } from "@/state/right-sidebar-state-store";
import { useDocxFillStore } from "@/state/docx-fill-store";
import { useOpenCommentCount } from "@/state/comments-store";
import { COMMENT_ICON_PATH } from "@/lib/domain/comments/comment-icons";
import { useHasUnreadChat } from "@/state/chat-unread-store";

/** Inline SVG paths keyed by tabKey (project pattern: inline SVG in headers) */
const TAB_SVG_PATHS: Record<string, string> = {
  backlinks:
    "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
  outline: "M4 6h16M4 12h16M4 18h7",
  tags: "M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z",
  chat: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z",
  properties: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z",
  // Calendar, the one left view with a panel of its own.
  view:
    "M8 2v4M16 2v4M3 10h18M5 6h14a2 2 0 012 2v11a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2z",
  // Desk lamp (lucide LampDesk) — studio's study-room identity; the old
  // sparkles glyph was overloaded across AI surfaces.
  studio:
    "M14 5l-3 3l2 7l8-8l-7-2Z M14 5l-3 3l-3-3l3-3l3 3Z M9.5 6.5L4 12l3 6 M3 22v-2c0-1.1.9-2 2-2h10a2 2 0 0 1 2 2v2H3Z",
  context:
    "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
  // Sticky note — comment threads on a note. Not a bubble: that is AI Chat.
  comments: COMMENT_ICON_PATH,
  // Table (lucide Table) — the database context rail's schema identity.
  database:
    "M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5z M3 10h18 M10 3v18",
  // Eye (lucide Eye) — what the model sees: the context ledger for a chat.
  modelContext:
    "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  // Form fields (lucide ListTodo-ish) — a document filled from a template.
  templateFields:
    "M4 5h16M4 5v4h16V5M4 13h16M4 13v4h16v-4M8 7h.01M8 15h.01",
};

/** Tab titles keyed by tabKey */
const TAB_TITLES: Record<string, string> = {
  backlinks: "Links",
  outline: "Outline",
  tags: "Tags",
  chat: "AI Chat",
  properties: "Block Properties",
  studio: "Studio",
  context: "Context",
  comments: "Comments",
  database: "Database",
  modelContext: "What the model sees",
  templateFields: "Template Fields",
};

interface RightSidebarHeaderProps {
  activeTab: RightSidebarTab;
  /**
   * The tabs RightSidebar resolved (claimed extension panel, virtual content
   * rules). When given, the header renders exactly these.
   */
  availableTabs?: RightSidebarTab[];
  onTabChange: (tab: RightSidebarTab) => void;
  /**
   * Sideview tabs are non-interactive until the active sidepanel has loaded
   * (spec §3.4) — prevents the "clickable but no-op / wrong tab" window.
   */
  disabled?: boolean;
  /**
   * Specific tab keys to render disabled (dimmed + unresponsive) while still
   * showing them — e.g. Studio in the compact panel embed.
   */
  disabledTabs?: string[];
  /**
   * Override the `>|` collapse toggle. When set, it fires this instead of the
   * shared right-panel-collapse store — the panel embed uses its own state.
   */
  onToggleCollapse?: () => void;
}

export function RightSidebarHeader({
  activeTab,
  availableTabs,
  onTabChange,
  disabled = false,
  disabledTabs,
  onToggleCollapse,
}: RightSidebarHeaderProps) {
  const { toggleCollapsed } = useRightPanelCollapseStore();
  const handleCollapseToggle = onToggleCollapse ?? toggleCollapsed;
  const selectedContentType = useContentStore((state) => state.selectedContentType);
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const claimedPanel = useClaimedContentSidebarPanel(selectedContentId);
  const isTemplateFill = useDocxFillStore((s) =>
    Boolean(selectedContentId && s.filled[selectedContentId]),
  );
  const selectedBlockId = useBlockStore((s) => s.selectedBlockId);
  // The Comments tab wears the note's unresolved count.
  const openComments = useOpenCommentCount(selectedContentId);
  // The Chat tab wears a dot while a chat left mid-reply hasn't been looked at
  // again, so a Folder Studio run the user moved away from isn't forgotten.
  const unreadChat = useHasUnreadChat(selectedContentId);
  const activeView = useLeftPanelViewStore((state) => state.activeView);
  const extensionManifest = getExtensionManifestForView(activeView);

  const viewTool = extensionManifest?.surfaces.includes("right-sidebar")
    ? ({
        id: `${extensionManifest.id}-right-sidebar`,
        label: extensionManifest.label,
        tabKey: "view",
      } as ToolDefinition)
    : null;

  const studioEnabled = useIsExtensionEnabled(STUDIO_EXTENSION_ID);

  // Get visible tabs from registry, filtered by current content type.
  // The Studio tab disappears when the extension is disabled (registry-
  // filter rule — same mechanism ContentToolbar uses for speed-reader).
  // Context stays: its links/tags sub-tabs are core surfaces.
  const registryTabs = queryTools({
    surface: "sidebar-tab",
    contentType: (selectedContentType as ContentType) ?? undefined,
  }).filter((tool) => studioEnabled || tool.tabKey !== STUDIO_TAB_KEY);

  const tabs = [...registryTabs];
  if (viewTool) {
    tabs.push(viewTool);
  }
  if (selectedBlockId) {
    tabs.push({
      id: "properties-tab",
      label: "Block Properties",
      tabKey: "properties",
    } as ToolDefinition);
  }

  if (isTemplateFill) {
    tabs.push({
      id: "template-fields-tab",
      label: "Template Fields",
      tabKey: "templateFields",
    } as ToolDefinition);
  }

  if (claimedPanel) {
    // A claimed content panel leads the rail.
    tabs.unshift({
      id: "claimed-content-sidebar",
      label: claimedPanel.label,
      tabKey: "extension",
    } as ToolDefinition);
  }

  // A narrow sidebar scrolls the rail: keep the active tab in sight.
  const activeTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Not scrollIntoView: it also scrolls the page's own containers, which
    // drags a collapsed sidebar into view.
    const tab = activeTabRef.current;
    const rail = tab?.parentElement;
    if (!tab || !rail) return;
    const tabBox = tab.getBoundingClientRect();
    const railBox = rail.getBoundingClientRect();
    if (tabBox.right > railBox.right) rail.scrollLeft += tabBox.right - railBox.right;
    else if (tabBox.left < railBox.left) rail.scrollLeft -= railBox.left - tabBox.left;
  }, [activeTab]);

  const uniqueTabs = tabs.filter((tool, index, list) => {
    const tabKey = tool.tabKey as RightSidebarTab | undefined;
    return (
      Boolean(tabKey) &&
      list.findIndex((candidate) => candidate.tabKey === tabKey) === index &&
      (!availableTabs || availableTabs.includes(tabKey as RightSidebarTab))
    );
  });

  return (
    <div className="dg-rightsidebar-tabs flex h-12 shrink-0 items-center border-b border-black/10 dark:border-white/10 px-2 gap-1">
      <div className="scrollbar-hide flex min-w-0 flex-1 items-center justify-around overflow-x-auto">
        {uniqueTabs.map((tool: ToolDefinition) => {
          const tabKey = tool.tabKey as RightSidebarTab | undefined;
          if (!tabKey) return null;

          const claimed = tabKey === "extension" && claimedPanel;
          const svgPath = claimed
            ? claimedPanel.svgPath
            : TAB_SVG_PATHS[tabKey];
          if (!svgPath) return null;

          const tabDisabled = disabled || (disabledTabs?.includes(tabKey) ?? false);
          const badge = tabKey === "comments" && openComments > 0 ? openComments : null;
          // Not on the rail that already shows it: the conversation's own tab marks it there.
          const chatDot = tabKey === "chat" && unreadChat && activeTab !== "chat";

          return (
            <button
              key={tool.id}
              ref={activeTab === tabKey ? activeTabRef : undefined}
              onClick={() => onTabChange(tabKey)}
              disabled={tabDisabled}
              className={`relative flex flex-1 items-center justify-center px-4 py-3 transition-colors ${
                tabDisabled ? "cursor-not-allowed opacity-40" : ""
              } ${
                activeTab === tabKey
                  ? "border-b-2 border-gold-primary text-ink-brand"
                  : "text-ink-muted hover:text-ink"
              }`}
              title={claimed ? claimedPanel.label : tabKey === "view" ? tool.label : `${TAB_TITLES[tabKey] ?? tool.label}${chatDot ? " — unread reply" : ""}`}
              type="button"
            >
              <svg
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d={svgPath}
                />
              </svg>
              {chatDot && (
                <span
                  role="img"
                  aria-label="Unread chat reply"
                  className="absolute left-1/2 top-2.5 ml-2 h-2 w-2 rounded-full bg-gold-primary"
                />
              )}
              {badge !== null && (
                <span
                  aria-label={`${badge} open comment${badge === 1 ? "" : "s"}`}
                  className="absolute right-2 top-1.5 min-w-[16px] rounded-full bg-gold-primary px-1 text-center text-[10px] font-semibold leading-4 text-ink"
                >
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Panel collapse toggle — must never be clipped */}
      <button
        onClick={handleCollapseToggle}
        className="shrink-0 rounded p-1 transition-colors hover:bg-wash-1 text-ink-muted hover:text-ink-brand"
        title="Collapse sidebar (Cmd+.)"
        type="button"
      >
        <PanelRightClose className="h-4 w-4" />
      </button>
    </div>
  );
}
