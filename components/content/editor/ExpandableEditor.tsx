/**
 * ExpandableEditor Component
 *
 * Collapsible TipTap editor that attaches to non-note content types.
 * Allows any ContentNode (file, folder, external, etc.) to have
 * rich-text notes via the shared NotePayload relation.
 *
 * Features:
 * - Universal expansion state (global, not per-node) via useNotesPanelStore
 * - Position toggle: notes can be above or below the main content
 * - Inline toolbar: Save as page template
 * - Compact MarkdownEditor for secondary editing
 * - Context-aware placeholder text
 */

"use client";

import { useCallback } from "react";
import type { SaveMeta } from "@/lib/domain/content/save-meta";
import { ChevronRight, ArrowUp, ArrowDown, BookmarkPlus } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { MarkdownEditor } from "./MarkdownEditor";
import { ReadAloudButton } from "@/components/content/tts/ReadAloudButton";
import { useNotesPanelStore } from "@/state/notes-panel-store";
import { useViewportMemory } from "@/lib/domain/content/use-viewport-memory";
import type { JSONContent } from "@tiptap/core";
import type { WikiLinkClickTarget } from "@/lib/domain/editor/extensions/wiki-link";

interface ExpandableEditorProps {
  /** ID of the content node this editor is attached to */
  contentId: string;
  /** Content type label for placeholder text */
  contentType: string;
  /** Existing note content (null if no notes yet) */
  noteContent: JSONContent | null;
  /**
   * Save handler — PATCHes to the content API. The optional `meta` arg
   * carries user-intent signals (`userInitiated`, `secondsSinceInput`)
   * observed by the inner MarkdownEditor; callers that PATCH content with
   * a destructive-shrink risk should forward this to their PATCH body so
   * the server's content:write shrink guard can bypass on real user intent.
   */
  onSave: (content: JSONContent, meta?: SaveMeta) => Promise<void>;
  /** Read-only mode */
  readOnly?: boolean;
  /** Callback when a wiki-link is clicked */
  onWikiLinkClick?: (target: WikiLinkClickTarget) => void;
  /** Fetch notes for wiki-link autocomplete */
  fetchNotesForWikiLink?: (query: string) => Promise<Array<{ id: string; title: string; slug: string; contentType?: string; row?: { rowId: string; tableId: string; tableTitle: string } }>>;
  promoteRowForWikiLink?: (row: { rowId: string; tableId: string }) => Promise<{ contentId: string } | null>;
  /** Fetch tags for tag autocomplete */
  fetchTags?: (query: string) => Promise<Array<{ id: string; name: string; slug: string; color: string | null; usageCount: number }>>;
  fetchPeopleMentions?: (query: string) => Promise<Array<{ id: string; personId: string; label: string; slug: string; email: string | null; phone: string | null; avatarUrl: string | null }>>;
  onPersonMentionClick?: (personId: string) => void;
  /** Create a new tag */
  createTag?: (tagName: string) => Promise<{ id: string; name: string; slug: string; color: string | null; usageCount: number }>;
  /** Callback to open Save as Page Template dialog */
  onSaveAsPageTemplate?: () => void;
  /**
   * Take the panel's free height instead of the 35vh drawer cap — used when
   * the content below (a folder's Contents section) is collapsed, so the
   * notes don't sit in a short box over empty space.
   */
  fill?: boolean;
  /** The layout fixes where notes go (folders: notes on top); hide the toggle. */
  positionLocked?: boolean;
}

/** Extract word count from TipTap JSON content */
function getWordCount(content: JSONContent | null): number {
  if (!content) return 0;

  function extractText(node: JSONContent): string {
    let text = "";
    if (node.text) text += node.text;
    if (node.content) {
      for (const child of node.content) {
        text += extractText(child) + " ";
      }
    }
    return text;
  }

  const text = extractText(content).trim();
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

/** Check if content has meaningful text (not just empty paragraphs) */
function hasNonEmptyContent(content: JSONContent | null): boolean {
  if (!content) return false;
  return getWordCount(content) > 0;
}

export function ExpandableEditor({
  contentId,
  contentType,
  noteContent,
  onSave,
  readOnly = false,
  onWikiLinkClick,
  fetchNotesForWikiLink,
  promoteRowForWikiLink,
  fetchTags,
  fetchPeopleMentions,
  onPersonMentionClick,
  createTag,
  onSaveAsPageTemplate,
  fill = false,
  positionLocked = false,
}: ExpandableEditorProps) {
  const { isExpanded, toggleExpanded, position, togglePosition } = useNotesPanelStore();

  // This drawer owns the "note" region for non-note content — the inner
  // MarkdownEditor is in `compact` mode and defers to us (see its
  // `useViewportMemory` call), so exactly one element writes this key.
  const notesViewportRef = useViewportMemory(contentId, "note");
  const hasContent = hasNonEmptyContent(noteContent);
  const wordCount = hasContent ? getWordCount(noteContent) : 0;

  // Provide empty doc when expanding without existing content
  const editorContent: JSONContent = noteContent ?? {
    type: "doc",
    content: [{ type: "paragraph" }],
  };

  const handleSave = useCallback(
    async (content: JSONContent, meta?: SaveMeta) => {
      await onSave(content, meta);
    },
    [onSave]
  );

  return (
    // `id` here is the scroll target for the AI's "click to view" link
    // on self-edit `NotePayloadCard`s — see ChatMessage.tsx.
    <div
      id="notes-panel-anchor"
      className={cn(
        "border-t border-white/10",
        fill && isExpanded && "flex min-h-0 flex-1 flex-col"
      )}
    >
      {/* Collapsible Header */}
      <div
        className={cn(
          "flex items-center w-full px-3",
          isExpanded && "border-b border-white/5"
        )}
      >
        {/* Toggle button — takes remaining space */}
        <button
          onClick={toggleExpanded}
          className="flex flex-1 items-center gap-2 py-1.5 text-left hover:bg-white/5 transition-colors duration-150 rounded"
        >
          <ChevronRight
            className={cn(
              "w-3.5 h-3.5 text-gray-400 transition-transform duration-200 flex-shrink-0",
              isExpanded && "rotate-90"
            )}
          />
          <span className="text-xs font-medium text-gray-400">
            {hasContent ? "Notes" : "Add notes"}
          </span>
          {hasContent && (
            <span className="text-xs text-gray-600">
              {wordCount} {wordCount === 1 ? "word" : "words"}
            </span>
          )}
        </button>

        {/* Inline toolbar — only visible when expanded */}
        {isExpanded && (
          <div className="flex items-center gap-0.5 ml-1">
            {/* Read this note aloud — proximate to the note itself, distinct
                from the toolbar Listen which reads the parent content's text. */}
            {hasContent && (
              <ReadAloudButton
                contentId={contentId}
                source="note"
                variant="icon"
              />
            )}
            {onSaveAsPageTemplate && (
              <button
                onClick={(e) => { e.stopPropagation(); onSaveAsPageTemplate(); }}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-gray-500 hover:bg-white/5 hover:text-gray-300 transition-colors"
                title="Save as page template"
                type="button"
              >
                <BookmarkPlus className="h-3 w-3" />
                <span className="hidden sm:inline">Save as page template</span>
              </button>
            )}
            {!positionLocked && (
            <button
              onClick={(e) => { e.stopPropagation(); togglePosition(); }}
              className="rounded p-1 text-gray-500 hover:bg-white/5 hover:text-gray-300 transition-colors"
              title={position === "below" ? "Move notes above content" : "Move notes below content"}
              type="button"
            >
              {position === "below" ? (
                <ArrowUp className="h-3 w-3" />
              ) : (
                <ArrowDown className="h-3 w-3" />
              )}
            </button>
            )}
          </div>
        )}
      </div>

      {/* Expandable Editor */}
      {isExpanded && (
        <div
          ref={notesViewportRef}
          className={cn("overflow-y-auto px-2 pb-1 pt-0", fill && "min-h-0 flex-1")}
          style={fill ? undefined : { maxHeight: "35vh" }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <MarkdownEditor
            contentId={contentId}
            content={editorContent}
            onSave={handleSave}
            editable={!readOnly}
            compact
            placeholder={`Add notes about this ${contentType}...`}
            onWikiLinkClick={onWikiLinkClick}
            fetchNotesForWikiLink={fetchNotesForWikiLink}
            promoteRowForWikiLink={promoteRowForWikiLink}
            fetchTags={fetchTags}
            fetchPeopleMentions={fetchPeopleMentions}
            onPersonMentionClick={onPersonMentionClick}
            createTag={createTag}
          />
        </div>
      )}
    </div>
  );
}
