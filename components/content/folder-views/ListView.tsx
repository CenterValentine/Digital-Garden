/**
 * List View
 *
 * Default folder view - displays children as a simple list.
 * M9 Phase 2: FolderPayload support
 */

"use client";

import { useState, useEffect, useRef } from "react";
import { useContentTreeVersionStore } from "@/state/content-tree-version-store";
import { Folder, FileText, File as FileIcon, Code, FileCode, ExternalLink, Table, MessageCircle, BarChart3, Target, GitBranch, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import type { FolderViewProps } from "./FolderViewContainer";
import { useContentStore } from "@/state/content-store";
import { getDisplayExtension } from "@/lib/domain/content/file-extension-utils";
import { buildContentListUrl } from "./content-query";
import { clientLogger } from "@/lib/core/logger/client";
import { compareSiblings } from "@/lib/domain/content/sibling-order";

interface ContentChild {
  id: string;
  title: string;
  contentType: string;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export function ListView({
  folderId,
  paneId,
  folderTitle,
  contentQuery,
  sortMode,
  includeReferencedContent,
}: FolderViewProps) {
  const glass0 = getSurfaceStyles("glass-0");
  const [children, setChildren] = useState<ContentChild[]>([]);
  const [loading, setLoading] = useState(true);
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const setSelectedContentId = useContentStore((state) => state.setSelectedContentId);
  const contentQueryKey = JSON.stringify(contentQuery ?? { parentId: folderId });
  // A tree change (rename, create, move, delete anywhere) refetches quietly;
  // "loading" shows only for a different folder or query, never for a refresh
  // of the one on screen (state/content-tree-version-store.ts).
  const treeVersion = useContentTreeVersionStore((s) => s.version);
  const shownQueryRef = useRef<string | null>(null);

  useEffect(() => {
    loadChildren();
  }, [folderId, contentQueryKey, sortMode, includeReferencedContent, treeVersion]);

  const loadChildren = async () => {
    try {
      if (shownQueryRef.current !== contentQueryKey) setLoading(true);
      shownQueryRef.current = contentQueryKey;
      const response = await fetch(
        buildContentListUrl(contentQuery ?? { parentId: folderId }),
        { credentials: "include" }
      );

      if (!response.ok) {
        throw new Error("Failed to load folder contents");
      }

      const data = await response.json();
      let items = data.data?.items || data.items || [];

      // Apply sorting if specified
      if (sortMode === "asc") {
        items = items.sort((a: ContentChild, b: ContentChild) =>
          a.title.localeCompare(b.title)
        );
      } else if (sortMode === "desc") {
        items = items.sort((a: ContentChild, b: ContentChild) =>
          b.title.localeCompare(a.title)
        );
      } else {
        // null = manual order: the tree's order exactly (displayOrder, then
        // title, then id). displayOrder alone left ties in whatever order the
        // API returned, so this view could disagree with the tree.
        items = items.sort(compareSiblings);
      }

      setChildren(items);
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "list_view_load:caught",
        summary: "list view load children failed",
        error,
      });
      toast.error("Failed to load folder contents");
    } finally {
      setLoading(false);
    }
  };

  const getIcon = (contentType: string) => {
    switch (contentType) {
      case "folder":
        return <Folder className="h-4 w-4" />;
      case "note":
        return <FileText className="h-4 w-4" />;
      case "file":
        return <FileIcon className="h-4 w-4" />;
      case "code":
        return <Code className="h-4 w-4" />;
      case "html":
      case "template":
        return <FileCode className="h-4 w-4" />;
      case "external":
        return <ExternalLink className="h-4 w-4" />;
      case "data":
        return <Table className="h-4 w-4" />;
      case "chat":
        return <MessageCircle className="h-4 w-4" />;
      case "visualization":
        return <BarChart3 className="h-4 w-4" />;
      case "hope":
        return <Target className="h-4 w-4" />;
      case "workflow":
        return <GitBranch className="h-4 w-4" />;
      case "shortcut":
        return <ArrowUpRight className="h-4 w-4" />;
      default:
        return <FileText className="h-4 w-4" />;
    }
  };

  const handleItemClick = (child: ContentChild) => {
    setSelectedContentId(child.id, {
      title: child.title,
      contentType: child.contentType,
      paneId,
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-gray-600 dark:text-gray-400">Loading folder contents...</div>
      </div>
    );
  }

  if (children.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center px-4">
        <Folder className="h-16 w-16 text-muted-foreground mb-4" />
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">This folder is empty</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Add content using the plus button or context menu
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="space-y-2">
        {children.map((child) => {
          const isSelected = child.id === selectedContentId;
          const displayExtension = getDisplayExtension(child);

          return (
            <button
              key={child.id}
              onClick={() => handleItemClick(child)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg border transition-colors text-left ${
                isSelected
                  ? "border-primary bg-primary/10 ring-2 ring-primary/20"
                  : "border-border hover:bg-muted/50"
              }`}
              style={
                isSelected
                  ? undefined
                  : {
                      background: glass0.background,
                      backdropFilter: glass0.backdropFilter,
                    }
              }
            >
              <div className={isSelected ? "text-primary" : "text-gray-600 dark:text-gray-400"}>
                {getIcon(child.contentType)}
              </div>
              <div className="flex-1 min-w-0">
                <div className={`text-sm font-medium truncate ${isSelected ? "text-primary" : "text-gray-900 dark:text-gray-100"}`}>
                  {child.title}
                  {displayExtension && (
                    <span className="text-gray-600 dark:text-gray-400">{displayExtension}</span>
                  )}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {child.contentType === "folder" ? "Folder" : "Document"}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
