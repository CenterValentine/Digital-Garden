/**
 * Dashboard View
 *
 * Rearrangeable tile layout using react-grid-layout.
 * Displays content as tiles that can be resized and repositioned.
 * M9 Phase 2: FolderPayload support
 */

"use client";

import { useState, useEffect, useRef } from "react";
import { useContentTreeVersionStore } from "@/state/content-tree-version-store";
import GridLayout, { Layout, verticalCompactor } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { FileText, Folder, File as FileIcon, Image as ImageIcon, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import type { FolderViewProps } from "./FolderViewContainer";
import { getDisplayExtension } from "@/lib/domain/content/file-extension-utils";
import { useContentStore } from "@/state/content-store";
import { buildContentListUrl } from "./content-query";
import { clientLogger } from "@/lib/core/logger/client";

interface ContentChild {
  id: string;
  title: string;
  contentType: string;
  displayOrder: number;
  note?: {
    searchText: string;
  };
  file?: {
    mimeType: string;
    url?: string | null;
    thumbnailUrl?: string | null;
  };
}

export function DashboardView({
  folderId,
  paneId,
  folderTitle,
  contentQuery,
  viewPrefs = {},
  onUpdateView,
}: FolderViewProps) {
  const glass0 = getSurfaceStyles("glass-0");
  const setSelectedContentId = useContentStore((state) => state.setSelectedContentId);
  const [items, setItems] = useState<ContentChild[]>([]);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState<Layout>([]);
  const contentQueryKey = JSON.stringify(contentQuery ?? { parentId: folderId });
  // A tree change (rename, create, move, delete anywhere) refetches quietly;
  // "loading" shows only for a different folder or query, never for a refresh
  // of the one on screen (state/content-tree-version-store.ts).
  const treeVersion = useContentTreeVersionStore((s) => s.version);
  const shownQueryRef = useRef<string | null>(null);
  const viewPrefsKey = JSON.stringify(viewPrefs);
  // Tracks whether the initial layout has settled so we don't fire onUpdateView
  // on the first react-grid-layout onLayoutChange that fires during initialization.
  const isLayoutInitializedRef = useRef(false);

  useEffect(() => {
    loadItems();
  }, [folderId, contentQueryKey, viewPrefsKey, treeVersion]);

  const loadItems = async () => {
    try {
      if (shownQueryRef.current !== contentQueryKey) setLoading(true);
      shownQueryRef.current = contentQueryKey;
      const response = await fetch(buildContentListUrl(contentQuery ?? { parentId: folderId }), { credentials: "include" });

      if (!response.ok) {
        throw new Error("Failed to load folder contents");
      }

      const data = await response.json();
      const loadedItems = data.data?.items || data.items || [];
      setItems(loadedItems);

      // Initialize grid layout from viewPrefs or create default
      const savedLayout = viewPrefs.layout as Layout | undefined;
      if (savedLayout && savedLayout.length > 0) {
        setLayout(savedLayout);
      } else {
        // Create default grid layout
        const defaultLayout = loadedItems.map((item: ContentChild, index: number) => ({
          i: item.id,
          x: (index % 3) * 4,
          y: Math.floor(index / 3) * 3,
          w: 4,
          h: 3,
        }));
        setLayout(defaultLayout);
      }
      // Allow onLayoutChange saves only AFTER initialization settles
      setTimeout(() => { isLayoutInitializedRef.current = true; }, 300);
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "dashboard_load:caught",
        summary: "dashboard view load items failed",
        error,
      });
      toast.error("Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  };

  const handleLayoutChange = (newLayout: Layout) => {
    setLayout(newLayout);

    // Only persist layout changes triggered by real user interaction,
    // not the initial onLayoutChange that react-grid-layout fires on mount.
    if (!isLayoutInitializedRef.current || !onUpdateView) return;

    setTimeout(async () => {
      try {
        await onUpdateView({
          viewPrefs: {
            ...viewPrefs,
            layout: newLayout,
          },
        });
      } catch (error) {
        clientLogger.error({
          layer: "ui",
          event: "dashboard_layout_save:caught",
          summary: "dashboard layout save failed",
          error,
        });
      }
    }, 500);
  };

  const handleItemClick = (item: ContentChild) => {
    setSelectedContentId(item.id, {
      title: item.title,
      contentType: item.contentType,
      paneId,
    });
  };

  const getIcon = (contentType: string) => {
    switch (contentType) {
      case "folder":
        return <Folder className="h-5 w-5" />;
      case "note":
        return <FileText className="h-5 w-5" />;
      case "file":
        return <FileIcon className="h-5 w-5" />;
      default:
        return <FileText className="h-5 w-5" />;
    }
  };

  const renderTileContent = (item: ContentChild) => {
    if (item.contentType === "file" && item.file) {
      const mimeType = item.file.mimeType.toLowerCase();
      if (mimeType.startsWith("image/")) {
        const imageUrl = item.file.thumbnailUrl || item.file.url;
        if (imageUrl) {
          return (
            <div className="h-full flex flex-col">
              <div className="flex-1 bg-black/5 rounded overflow-hidden">
                {/* User uploads come via presigned URLs from R2/S3/Vercel Blob — next/image */}
                {/* would need remotePatterns + the URLs are short-lived signed tokens. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl}
                  alt={item.title}
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          );
        }
      }
    }

    if (item.contentType === "note" && item.note) {
      const preview = item.note.searchText.substring(0, 150);
      return (
        <div className="h-full flex flex-col">
          <p className="text-xs text-gray-600 dark:text-gray-400 line-clamp-4 flex-1">
            {preview}
          </p>
        </div>
      );
    }

    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-muted-foreground">{getIcon(item.contentType)}</div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-gray-600 dark:text-gray-400">Loading dashboard...</div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-4">
        <ImageIcon className="h-16 w-16 text-muted-foreground mb-4" />
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">No items in this folder</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Create content to see it displayed as dashboard tiles
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto p-6">
      <GridLayout
        className="layout"
        layout={layout}
        width={1200}
        gridConfig={{
          cols: 12,
          rowHeight: 100,
          margin: [10, 10],
          containerPadding: null,
          maxRows: Infinity,
        }}
        dragConfig={{
          enabled: true,
          handle: ".drag-handle",
          bounded: false,
          threshold: 3,
        }}
        compactor={verticalCompactor}
        onLayoutChange={handleLayoutChange}
      >
        {items.map((item) => {
          const displayExtension = getDisplayExtension(item);

          return (
          <div
            key={item.id}
            className="rounded-lg border border-border overflow-hidden cursor-pointer hover:border-primary/30 transition-colors"
            style={{
              background: glass0.background,
              backdropFilter: glass0.backdropFilter,
            }}
            onClick={() => handleItemClick(item)}
          >
            <div className="drag-handle cursor-move border-b border-border px-3 py-2 bg-muted/50">
              <div className="flex items-center gap-2">
                <div className="text-gray-600 dark:text-gray-400">{getIcon(item.contentType)}</div>
                <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate flex-1">
                  {item.title}
                  {displayExtension && (
                    <span className="text-gray-600 dark:text-gray-400">{displayExtension}</span>
                  )}
                </h4>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleItemClick(item);
                  }}
                  className="flex-shrink-0 p-1 rounded hover:bg-white/20 transition-colors"
                  title="Open in main panel"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-gray-600 dark:text-gray-400" />
                </button>
              </div>
            </div>
            <div className="p-3">{renderTileContent(item)}</div>
          </div>
          );
        })}
      </GridLayout>
    </div>
  );
}
