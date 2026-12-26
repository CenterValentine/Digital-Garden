/**
 * Tags Panel Component
 *
 * Displays tags associated with the currently selected content node
 * Shows tags as colored pills with click-to-jump functionality
 *
 * M6: Search & Knowledge Features - Tags
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useContentStore } from "@/state/content-store";
import { useEditorStatsStore } from "@/state/editor-stats-store";
import { isUuid } from "@/lib/domain/content/uuid";
import { resolveExtensionVirtualContentType } from "@/lib/extensions/client-registry";
import { clientLogger } from "@/lib/core/logger/client";

interface Tag {
  id: string;
  name: string;
  slug: string;
  color: string | null;
  positions: Array<{ offset: number; context: string }>;
  linkedAt: string;
}

interface TagsPanelProps {
  contentId?: string | null;
}

export function TagsPanel({ contentId }: TagsPanelProps) {
  const clearSelection = useContentStore((state) => state.clearSelection);
  const { lastSaved } = useEditorStatsStore();
  const [tags, setTags] = useState<Tag[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const hasLoadedRef = useRef(false);

  // Prevent hydration mismatch by only rendering after mount
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!contentId) {
      setTags([]);
      hasLoadedRef.current = false;
      return;
    }

    // Skip fetching for temporary ids (files being created) and for an
    // extension's virtual tabs (`reader:research`, `person:…`): they have no
    // ContentNode, so there is nothing to tag — and a non-UUID id in the
    // route's Prisma filter is a 500, not an empty list.
    if (contentId.startsWith("temp-") || resolveExtensionVirtualContentType(contentId) || !isUuid(contentId)) {
      setTags([]);
      setIsLoading(false);
      return;
    }

    const fetchTags = async () => {
      // Only show loading spinner on initial load, not on refreshes
      if (!hasLoadedRef.current) {
        setIsLoading(true);
      }
      setError(null);

      try {
        const response = await fetch(`/api/content/tags/content/${contentId}`);

        // Handle 404 - content no longer exists (stale localStorage/URL)
        if (response.status === 404) {
          clientLogger.warn({
            layer: "ui",
            event: "tags_panel_content:stale_cleared",
            summary: "content 404 — clearing stale selection",
            attrs: { content_id: contentId },
          });
          toast.error("Note not found. It may have been deleted.");
          clearSelection();
          return;
        }

        if (!response.ok) {
          throw new Error(`Failed to fetch tags: ${response.status}`);
        }

        const data = await response.json();
        setTags(data);
        hasLoadedRef.current = true;
      } catch (err) {
        clientLogger.error({
          layer: "ui",
          event: "tags_panel_fetch:caught",
          summary: "tags fetch failed (TagsPanel)",
          attrs: { content_id: contentId },
          error: err,
        });
        setError(err instanceof Error ? err.message : "Failed to load tags");
      } finally {
        setIsLoading(false);
      }
    };

    fetchTags();
  }, [clearSelection, contentId, lastSaved]); // Refetch when content changes or note is saved

  // Show skeleton during SSR to prevent hydration mismatch
  if (!mounted) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-ink-muted">Loading...</div>
      </div>
    );
  }

  if (!contentId) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-ink-muted">
        No content selected
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-ink-muted">Loading tags...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-ink-danger">{error}</div>
      </div>
    );
  }

  if (tags.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-sm text-ink-muted px-4">
        <div className="mb-2">No tags found</div>
        <div className="text-xs text-ink-muted text-center">
          Add tags by typing <code className="text-ink-accent">#tag</code> in the editor
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      <div className="text-xs font-medium text-ink-muted uppercase tracking-wide">
        Tags ({tags.length})
      </div>

      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => (
          <TagPill key={tag.id} tag={tag} />
        ))}
      </div>

      {/* Tag positions list */}
      <div className="space-y-2 border-t border-white/10 pt-4">
        {tags.map((tag) =>
          tag.positions.length > 1 ? (
            <div key={tag.id} className="space-y-1">
              <div className="text-xs text-ink-muted">
                #{tag.name} ({tag.positions.length} occurrences)
              </div>
              <div className="space-y-1 pl-2">
                {tag.positions.map((position, index) => (
                  <button
                    key={index}
                    onClick={() => handleJumpToPosition(position.offset)}
                    className="w-full text-left text-xs text-ink-muted hover:text-ink-accent transition-colors truncate"
                    title={position.context}
                  >
                    {index + 1}. {position.context}
                  </button>
                ))}
              </div>
            </div>
          ) : null
        )}
      </div>
    </div>
  );
}

interface TagPillProps {
  tag: Tag;
}

function TagPill({ tag }: TagPillProps) {
  const color = tag.color || "#3b82f6";

  return (
    <button
      onClick={() => {
        if (tag.positions.length > 0) {
          handleJumpToPosition(tag.positions[0].offset);
        }
      }}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all hover:scale-105"
      style={{
        backgroundColor: `${color}20`,
        color: color,
        border: `1px solid ${color}40`,
      }}
      title={`Click to jump to first occurrence (${tag.positions.length} total)`}
    >
      <span className="text-xs opacity-75">#</span>
      <span>{tag.name}</span>
      {tag.positions.length > 1 && (
        <span className="text-xs opacity-60">×{tag.positions.length}</span>
      )}
    </button>
  );
}

/**
 * Jump to a specific character offset in the editor
 * TODO: This requires access to the editor instance
 * Will be connected when integrating with MarkdownEditor component
 */
function handleJumpToPosition(_offset: number) {
  // TODO: Implement scroll-to-position in editor
  // This will require exposing editor instance or creating a store
}
