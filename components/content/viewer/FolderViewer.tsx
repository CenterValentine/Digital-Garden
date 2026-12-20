/**
 * Folder Viewer Component
 *
 * Displays folder contents with configurable view modes:
 * - list (default): Simple list view
 * - gallery: Media-focused grid
 * - kanban: Drag-drop cards
 * - dashboard: Rearrangeable tiles
 * - canvas: Visual graph
 */

"use client";

import { useContentTreeVersionStore } from "@/state/content-tree-version-store";
import { useState, useEffect, useCallback } from "react";
import { ChevronRight, Folder } from "lucide-react";
import { LayoutSwitcher } from "@/components/content/views/LayoutSwitcher";

type FolderLayout = "list" | "gallery" | "kanban" | "dashboard" | "canvas";
const FOLDER_LAYOUTS: readonly FolderLayout[] = ["list", "gallery", "kanban", "dashboard", "canvas"];
import { FolderViewContainer } from "@/components/content/folder-views/FolderViewContainer";
import type { WorkspacePaneId } from "@/state/content-store";
import { toast } from "sonner";
import { clientLogger } from "@/lib/core/logger/client";

interface FolderViewerProps {
  contentId: string;
  paneId: WorkspacePaneId;
  title: string;
  viewMode?: "list" | "gallery" | "kanban" | "dashboard" | "canvas";
  sortMode?: string | null;
  viewPrefs?: Record<string, unknown>;
  includeReferencedContent?: boolean;
  /**
   * Render as a collapsible "Contents" section under the item's notes (the
   * folder layout and the charter layout) instead of a full-panel viewer.
   * The header becomes the toggle; the view switcher shows only when open.
   */
  section?: {
    collapsed: boolean;
    onToggle: () => void;
  };
}

export function FolderViewer({
  contentId,
  paneId,
  title,
  viewMode: initialViewMode = "list",
  sortMode = null,
  viewPrefs: initialViewPrefs = {},
  includeReferencedContent = false,
  section,
}: FolderViewerProps) {
  const [viewMode, setViewMode] = useState<"list" | "gallery" | "kanban" | "dashboard" | "canvas">(initialViewMode);
  const [viewPrefs, setViewPrefs] = useState<Record<string, unknown>>(initialViewPrefs);

  // Sync local viewMode and viewPrefs state with prop changes (for persistence)
  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    setViewPrefs(initialViewPrefs);
  }, [initialViewPrefs]);

  // Callback to update folder view settings
  const handleUpdateView = useCallback(
    async (updates: {
      viewMode?: "list" | "gallery" | "kanban" | "dashboard" | "canvas";
      sortMode?: string | null;
      viewPrefs?: Record<string, unknown>;
      includeReferencedContent?: boolean;
    }) => {
      try {
        const response = await fetch(`/api/content/folder/${contentId}/view`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(updates),
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error?.message || "Failed to update folder view");
        }

        await response.json();
        // The detail cache can't see this route's write; let the next
        // read of this item ask for a fresh copy.
        useContentTreeVersionStore.getState().bump();

        // Update local state
        if (updates.viewMode) {
          setViewMode(updates.viewMode);
        }
        if (updates.viewPrefs) {
          setViewPrefs(updates.viewPrefs);
        }

        toast.success("View updated");
      } catch (err) {
        clientLogger.error({
          layer: "ui",
          event: "folder_view_update:caught",
          summary: "folder view update failed (FolderViewer)",
          attrs: { content_id: contentId },
          error: err,
        });
        toast.error("Failed to update folder view", {
          description: err instanceof Error ? err.message : "An unexpected error occurred",
        });
      }
    },
    [contentId]
  );

  const collapsed = section?.collapsed === true;

  return (
    <div className={collapsed ? "flex flex-none flex-col" : "flex h-full flex-col"}>
      {/* Header */}
      <div
        className={`flex items-center justify-between ${
          // The Contents bar is the Notes bar's sibling: same 12px inset, same
          // height, so the two chevrons and titles line up down the page.
          section ? "border-t px-3" : "px-6 py-2"
        } ${collapsed ? "" : "border-b"} border-border`}
      >
        {section ? (
          <button
            type="button"
            onClick={section.onToggle}
            aria-expanded={!collapsed}
            className="flex flex-1 items-center gap-2 rounded py-1.5 text-left"
          >
            <ChevronRight
              className={`h-3.5 w-3.5 flex-shrink-0 text-muted-foreground transition-transform duration-200 ${
                collapsed ? "" : "rotate-90"
              }`}
            />
            <span className="text-xs font-medium text-muted-foreground">Contents</span>
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <Folder className="h-4 w-4 text-gray-600 dark:text-gray-400" />
            <h1 className="text-sm font-medium text-gray-900 dark:text-gray-100 leading-tight">{title}</h1>
          </div>
        )}

        {/* Layout switcher — the same control databases use (LayoutSwitcher) */}
        <LayoutSwitcher
          options={FOLDER_LAYOUTS}
          active={viewMode}
          onPick={(mode) => void handleUpdateView({ viewMode: mode as FolderLayout })}
          className={collapsed ? "hidden" : undefined}
        />
      </div>

      {/* Content - Delegated to FolderViewContainer. Unmounted while the
          section is collapsed, so a closed section costs no fetch. */}
      {!collapsed && (
      <div className="min-h-0 flex-1 overflow-auto">
        <FolderViewContainer
          viewMode={viewMode}
          folderId={contentId}
          paneId={paneId}
          folderTitle={title}
          viewPrefs={viewPrefs}
          sortMode={sortMode}
          includeReferencedContent={includeReferencedContent}
          onUpdateView={handleUpdateView}
        />
      </div>
      )}
    </div>
  );
}
