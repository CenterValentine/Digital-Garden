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

import { useState, useEffect, useCallback } from "react";
import { ChevronRight, Folder, List, LayoutGrid, Columns3, LayoutDashboard, Network } from "lucide-react";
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

  // Handler for view mode toggle buttons
  const handleViewModeChange = async (newMode: "list" | "gallery" | "kanban" | "dashboard" | "canvas") => {
    await handleUpdateView({ viewMode: newMode });
  };

  // View mode icons
  const viewModeIcons = {
    list: <List className="h-4 w-4" />,
    gallery: <LayoutGrid className="h-4 w-4" />,
    kanban: <Columns3 className="h-4 w-4" />,
    dashboard: <LayoutDashboard className="h-4 w-4" />,
    canvas: <Network className="h-4 w-4" />,
  };

  const collapsed = section?.collapsed === true;

  return (
    <div className={collapsed ? "flex flex-none flex-col" : "flex h-full flex-col"}>
      {/* Header */}
      <div
        className={`flex items-center justify-between px-6 ${
          section ? "border-t py-1" : "py-2"
        } ${collapsed ? "" : "border-b"} border-border`}
      >
        {section ? (
          <button
            type="button"
            onClick={section.onToggle}
            aria-expanded={!collapsed}
            className="-mx-2 flex flex-1 items-center gap-2 rounded px-2 py-1.5 text-left transition-colors duration-150 hover:bg-muted"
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

        {/* View Mode Toggle */}
        <div
          className={`flex items-center gap-1 rounded-md border border-border bg-muted/50 p-1 ${
            collapsed ? "hidden" : ""
          }`}
        >
          {(["list", "gallery", "kanban", "dashboard", "canvas"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => handleViewModeChange(mode)}
              className={`rounded p-1.5 transition-colors ${
                viewMode === mode
                  ? "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
              title={`${mode.charAt(0).toUpperCase() + mode.slice(1)} view`}
            >
              {viewModeIcons[mode]}
            </button>
          ))}
        </div>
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
