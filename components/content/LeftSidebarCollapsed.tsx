/**
 * Left Sidebar Collapsed (Icon Bar)
 *
 * Shows when panel is in "hidden" mode.
 * Displays icon-only view with ability to expand back to full mode.
 */

"use client";

import { Folder, Inbox, Search, Puzzle } from "lucide-react";
import { useSearchStore } from "@/state/search-store";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { renderExtensionIcon } from "@/lib/extensions";
import { useExtensionHeaderNavItems } from "@/lib/extensions/client-registry";
import { useNotificationsStore } from "@/state/notifications-store";
import { ScribeLauncher } from "@/components/content/ai/scribe/ScribeLauncher";

export function LeftSidebarCollapsed() {
  const { isSearchOpen, toggleSearch } = useSearchStore();
  const { setMode } = useLeftPanelCollapseStore();
  const { activeView, setActiveView } = useLeftPanelViewStore();
  const extensionNavItems = useExtensionHeaderNavItems();
  const unreadCount = useNotificationsStore((state) => state.unreadCount);

  const handleSearchClick = () => {
    // Expand panel and open search
    setMode("full");
    setActiveView("search");
    if (!isSearchOpen) {
      toggleSearch();
    }
  };

  const handleFilesClick = () => {
    // Expand panel and show files
    setMode("full");
    setActiveView("files");
    if (isSearchOpen) {
      toggleSearch();
    }
  };

  const handleExtensionsClick = () => {
    // Expand panel and show extensions
    setMode("full");
    setActiveView("extensions");
    if (isSearchOpen) {
      toggleSearch();
    }
  };

  const handleInboxClick = () => {
    setMode("full");
    setActiveView("inbox");
    if (isSearchOpen) {
      toggleSearch();
    }
  };

  return (
    <div className="flex h-full w-12 flex-col items-center border-r border-black/10 dark:border-white/10 bg-wash-2 py-2 gap-1">
      {/* Files icon */}
      <button
        onClick={handleFilesClick}
        className={`rounded p-2 transition-colors ${
          activeView === "files"
            ? "text-ink-brand bg-wash-1"
            : "text-ink-muted hover:bg-wash-1 hover:text-ink-brand"
        }`}
        title="Files"
        type="button"
      >
        <Folder className="h-5 w-5" />
      </button>

      {/* Search icon */}
      <button
        onClick={handleSearchClick}
        className={`rounded p-2 transition-colors ${
          activeView === "search"
            ? "text-ink-brand bg-wash-1"
            : "text-ink-muted hover:bg-wash-1 hover:text-ink-brand"
        }`}
        title="Search (Cmd+Shift+F)"
        type="button"
      >
        <Search className="h-5 w-5" />
      </button>

      {/* Extensions app */}
      <button
        onClick={handleExtensionsClick}
        className={`rounded p-2 transition-colors ${
          activeView === "extensions"
            ? "text-ink-brand bg-wash-1"
            : "text-ink-muted hover:bg-wash-1 hover:text-ink-brand"
        }`}
        title="Extensions"
        type="button"
      >
        <Puzzle className="h-5 w-5" />
      </button>

      {/* Scribe launcher — mirrors the expanded header's standout slot */}
      <ScribeLauncher collapsed />

      {/* Inbox icon — core view */}
      <button
        onClick={handleInboxClick}
        className={`relative rounded p-2 transition-colors ${
          activeView === "inbox"
            ? "text-ink-brand bg-wash-1"
            : "text-ink-muted hover:bg-wash-1 hover:text-ink-brand"
        }`}
        title="Inbox"
        type="button"
      >
        <Inbox className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-primary-fill" />
        )}
      </button>

      {extensionNavItems.map(({ item, ActionComponent }) => {
        if (item.type === "action") {
          return ActionComponent ? (
            <ActionComponent
              key={item.id}
              item={item}
              collapsed
              className="rounded p-2 text-ink-muted transition-colors hover:bg-wash-1 hover:text-ink-brand"
              iconClassName="h-5 w-5"
            />
          ) : null;
        }

        return (
          <button
            key={item.view}
            onClick={() => {
              setMode("full");
              setActiveView(item.view);
              if (isSearchOpen) toggleSearch();
            }}
            className={`rounded p-2 transition-colors ${
              activeView === item.view
                ? "text-ink-brand bg-wash-1"
                : "text-ink-muted hover:bg-wash-1 hover:text-ink-brand"
            }`}
            title={item.title ?? item.label}
            type="button"
          >
            {renderExtensionIcon(item.iconName, "h-5 w-5")}
          </button>
        );
      })}
    </div>
  );
}
