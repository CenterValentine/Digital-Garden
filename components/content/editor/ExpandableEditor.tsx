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

import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { SaveMeta } from "@/lib/domain/content/save-meta";
import { ChevronRight, ArrowUp, ArrowDown, BookmarkPlus } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { MarkdownEditor } from "./MarkdownEditor";
import { ReadAloudButton } from "@/components/content/tts/ReadAloudButton";
import { useNotesPanelStore, type NotesPanelPosition } from "@/state/notes-panel-store";
import {
  NOTES_MIN_HEIGHT,
  heightAfterDrag,
  heightAfterKey,
  maxNotesHeight,
} from "@/lib/domain/content/notes-pane-size";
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
  /**
   * Where the drawer actually sits relative to the viewer, when the layout
   * decides (a folder forces "above" whatever the saved toggle says). The
   * resize handle goes on the edge that touches the viewer, so it must know.
   * Omitted: the saved toggle.
   */
  placement?: NotesPanelPosition;
  /**
   * Offer the resize handle and honour the saved height. On by default: the
   * drawer normally shares a pane with a viewer it can trade room with. Turn off
   * where it sits inside a scrolling page instead (a contact's profile card).
   */
  resizable?: boolean;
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
  placement,
  resizable: allowResize = true,
}: ExpandableEditorProps) {
  const {
    isExpanded,
    toggleExpanded,
    position: savedPosition,
    togglePosition,
    height,
    setHeight,
    resetHeight,
  } = useNotesPanelStore();
  const position = placement ?? savedPosition;

  // ── Resize handle ─────────────────────────────────────────────────────
  // While the pointer is down the height lives in local state, so a drag is
  // one React update per frame and ONE localStorage write on release.
  const wrapperRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startY: number; startHeight: number; max: number } | null>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  /** Current body height and the most it may grow to, read from the live DOM. */
  const measure = useCallback((): { current: number; max: number } | null => {
    const wrapper = wrapperRef.current;
    const body = wrapper?.querySelector<HTMLElement>("[data-notes-body]");
    const viewer = wrapper?.parentElement?.querySelector<HTMLElement>("[data-notes-viewer]");
    if (!body) return null;
    const current = body.offsetHeight;
    // Without a measurable viewer (it isn't there on every layout), allow what
    // the window would: never more than 70% of it.
    const max = viewer
      ? maxNotesHeight({ bodyHeight: current, viewerHeight: viewer.offsetHeight })
      : Math.floor(window.innerHeight * 0.7);
    return { current, max };
  }, []);

  const onHandlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const m = measure();
    if (!m) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startHeight: m.current, max: m.max };
    setDragHeight(m.current);
  };
  const onHandlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setDragHeight(
      heightAfterDrag({ startHeight: d.startHeight, startY: d.startY, y: event.clientY, placement: position, max: d.max })
    );
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const next = heightAfterDrag({
      startHeight: d.startHeight,
      startY: d.startY,
      y: event.clientY,
      placement: position,
      max: d.max,
    });
    setDragHeight(null);
    // A click that never moved is not a resize: don't pin the height.
    if (next !== d.startHeight) setHeight(next);
  };
  const onHandleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      resetHeight();
      return;
    }
    const m = measure();
    if (!m) return;
    const next = heightAfterKey({
      key: event.key,
      shift: event.shiftKey,
      startHeight: m.current,
      placement: position,
      max: m.max,
    });
    if (next === null) return;
    event.preventDefault();
    setHeight(next);
  };

  const shownHeight = allowResize ? (dragHeight ?? height) : null;
  const resizable = allowResize && isExpanded && !fill;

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
      ref={wrapperRef}
      className={cn(
        "relative flex flex-col border-t border-white/10",
        // The edge that touches the viewer always has a border: the top edge is
        // already drawn above; with the notes ABOVE the viewer, the bottom is
        // the touching edge and needs its own.
        position === "above" && "border-b",
        // Open: free to shrink when the pane is short, so a saved height from a
        // tall window can never push the viewer out. Closed: just the header.
        isExpanded ? "min-h-0" : "shrink-0",
        fill && isExpanded && "flex-1"
      )}
    >
      {/* Resize handle — on the edge that TOUCHES the viewer: the top edge when
          the notes are below it, the bottom edge when they are above. Straddles
          the border so the grab area is wider than the 1px line. */}
      {resizable && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize notes"
          aria-valuemin={NOTES_MIN_HEIGHT}
          aria-valuenow={shownHeight ?? undefined}
          tabIndex={0}
          title="Drag to resize notes · double-click to reset"
          className={cn(
            "group absolute inset-x-0 z-10 h-2 cursor-row-resize touch-none select-none outline-none",
            position === "below" ? "-top-1" : "-bottom-1"
          )}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={resetHeight}
          onKeyDown={onHandleKeyDown}
        >
          {/* Nothing is drawn while idle: the row-resize cursor is the signal
              (owner, 2026-12-17). The line shows only while dragging, or when a
              keyboard user has focused the handle. */}
          <div
            className={cn(
              "absolute inset-x-0 top-1/2 h-px -translate-y-1/2",
              dragHeight !== null
                ? "bg-blue-400/80"
                : "bg-transparent group-focus-visible:bg-blue-400/80"
            )}
          />
        </div>
      )}
      {/* Collapsible Header */}
      <div
        className={cn(
          "flex w-full shrink-0 items-center px-3",
          isExpanded && "border-b border-white/5"
        )}
      >
        {/* Toggle button — takes remaining space */}
        <button
          onClick={toggleExpanded}
          className="flex flex-1 items-center gap-2 py-1.5 text-left rounded"
        >
          <ChevronRight
            className={cn(
              "w-3.5 h-3.5 text-ink-muted transition-transform duration-200 flex-shrink-0",
              isExpanded && "rotate-90"
            )}
          />
          <span className="text-xs font-medium text-ink-muted">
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
          data-notes-body
          className={cn("min-h-0 overflow-y-auto px-2 pb-1 pt-0", fill && "flex-1")}
          // Never resized: size to the note, up to 35vh (the original rule).
          // Resized: exactly the height the person chose — it may still shrink
          // (min-h-0 on the wrapper and here) if the pane gets shorter.
          style={fill ? undefined : shownHeight !== null ? { height: shownHeight } : { maxHeight: "35vh" }}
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
