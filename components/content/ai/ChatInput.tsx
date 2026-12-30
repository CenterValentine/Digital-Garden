/**
 * ChatInput Component
 *
 * Contenteditable composer with inline mention pills.
 *
 *   - `value` is the canonical string: text interleaved with
 *     `@[Title](id)` tokens. Mentions render as atomic, non-editable
 *     pill spans inside the editable surface; backspace removes them
 *     in one keystroke (browser default for contenteditable=false).
 *   - On input, the DOM is serialized back to that same canonical
 *     string and emitted via `onChange`. The parent never sees plain
 *     `@Title` — that intermediate form is gone.
 *   - `@` opens the mention picker, `/` opens commands. On select,
 *     the trigger query is replaced atomically at the captured Range.
 *   - Drag-from-file-tree drops insert a mention pill at the caret via
 *     react-dnd's `useDrop({ accept: "NODE" })`.
 */

"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  type KeyboardEvent,
  type FormEvent,
} from "react";
import { ArrowUp, Square, Mic, Paperclip, Plus, X, FileText, Loader2, ScrollText, ListChecks, ScanText } from "lucide-react";
import { ContentTreePicker, type PickerTarget } from "@/components/content/pickers/ContentTreePicker";
import { imageTextHint } from "@/lib/features/ocr/attachment-hint";
import { useDrop } from "react-dnd";
import { cn } from "@/lib/core/utils";
import { FOCUS_RING, HOVER_WASH } from "./scribe/scribe-classes";
import {
  ChatSuggestionMenu,
  type SuggestionItem,
} from "./ChatSuggestionMenu";
import type { ChatStatus } from "ai";
import type {
  ChatAttachment,
  ActiveCharter,
  ActiveQuest,
} from "@/lib/domain/ai/use-conversation-engine";
import { useTreeDragStore } from "@/state/tree-drag-store";
import { useImagePreviewStore } from "@/state/image-preview-store";
import { useContentStore } from "@/state/content-store";
import { PanelPageContextBar } from "./PanelPageContextBar";
import { isPanelEmbedSurface } from "@/lib/domain/browser-extension/panel-bridge";
import { MENTION_RE } from "@/lib/domain/ai/mention-markup";
import { parseColumnAnchor } from "@/lib/domain/data/column-anchor";
import { listDatabaseColumnAnchors } from "@/lib/domain/data/column-link-anchors";
import ledgerStyles from "./scribe/scribe.module.css";

// react-arborist's drag source type. Must match `type: "NODE"` in
// node_modules/react-arborist/dist/main/dnd/drag-hook.js so the composer
// registers as a valid drop target — otherwise react-dnd's window-level
// dragover handler stamps dropEffect="none" and the browser silently
// suppresses the drop event.
const ARBORIST_DRAG_TYPE = "NODE";

interface ArboristDragItem {
  id: string;
  dragIds: string[];
}


/** Platform-appropriate modifier name for the mention-pill open hint. */
const OPEN_MODIFIER_LABEL =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘"
    : "Ctrl";

interface ChatInputProps {
  /** Canonical value: text + `@[Title](id)` tokens. */
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  status: ChatStatus;
  disabled?: boolean;
  placeholder?: string;
  /** Called when user types @ followed by a query */
  onMentionSearch?: (query: string) => void;
  /** Results returned from mention search */
  mentionResults?: SuggestionItem[];
  /** Static list of / command items (tool hints + playbook attach entries) */
  commandItems?: SuggestionItem[];
  /** Called when a `/` selection is a playbook (contentType "playbook") — attach instead of inserting text. */
  onAttachCharter?: (item: SuggestionItem) => void;
  /**
   * Fires after a mention pill is inserted. Folder mentions use this to
   * start the pre-flight context gate (plan Phase 4 / sweep B5) while the
   * user is still typing.
   */
  onMentionInserted?: (item: SuggestionItem) => void;
  /**
   * Resolve a mention that is not yet a node — database rows (plan Phase 5)
   * promote on selection. Returns the item rewritten with a real id, or
   * null on failure. Without it, row items degrade to plain text.
   */
  onResolveMention?: (item: SuggestionItem) => Promise<SuggestionItem | null>;
  /** The playbook currently attached to this conversation, if any. */
  activeCharter?: ActiveCharter | null;
  /** The quest ledger this thread has written into (pinned once items land). */
  activeQuest?: ActiveQuest | null;
  /** Open the quest's ledger — omit to render the chip as a non-interactive label. */
  onOpenQuestLedger?: (contentId: string) => void;
  /** Open the attached charter. */
  onOpenCharter?: (contentId: string) => void;
  /** Detach the active playbook (dismiss the chip). */
  onDetachCharter?: () => void;
  /**
   * Slot for controls on the left of the footer row — typically the
   * make/model picker.
   */
  footerLeading?: React.ReactNode;
  // ── attachments ──
  attachments?: ChatAttachment[];
  onAddFiles?: (files: File[] | FileList) => void;
  onRemoveAttachment?: (id: string) => void;
  attachmentsUploading?: boolean;
  supportsImages?: boolean;
  /**
   * Show a "+" that opens the canonical tree-browse picker
   * (`ContentTreePicker`) so the user can attach notes, folders and
   * databases without dragging them from the tree. A pick inserts the same
   * `@[Title](id)` mention pill a tree drop does. Scribe asks for this
   * (owner, 2026-11-07); the sidebar chat keeps drag + `@`.
   */
  treePick?: boolean;
  /** Scribe's ledger page: a ruled writing line aligned to the margin, no box. */
  ledger?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSubmit,
  onStop,
  status,
  disabled = false,
  placeholder = "Ask anything...",
  onMentionSearch,
  mentionResults = [],
  commandItems = [],
  onAttachCharter,
  onMentionInserted,
  onResolveMention,
  activeCharter = null,
  activeQuest = null,
  onOpenQuestLedger,
  onOpenCharter,
  onDetachCharter,
  footerLeading,
  attachments = [],
  onAddFiles,
  onRemoveAttachment,
  attachmentsUploading = false,
  supportsImages = true,
  treePick = false,
  ledger = false,
}: ChatInputProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The "+" tree picker's anchor; non-null while it is open.
  const [treePickAnchor, setTreePickAnchor] = useState<HTMLElement | null>(null);
  // The last value we emitted via onChange. When `value` prop comes back
  // identical, we skip re-rendering the DOM so the caret stays put.
  //
  // Seeded to `null` (not `value`) so the `[value]` effect ALWAYS paints on
  // mount — including the case where `value` is a rehydrated sticky draft.
  // If we seeded with `value`, the mount guard `value === lastEmittedRef`
  // would short-circuit and the contenteditable would render empty while
  // state still held the draft (invisible-but-sendable text). That was the
  // root cause of the "drafts don't restore on reload" bug.
  const lastEmittedRef = useRef<string | null>(null);
  // Range marking the trigger position (start = the `@` or `/` char,
  // end = current caret). Stable across renders because we don't rewrite
  // the DOM during typing.
  const triggerRangeRef = useRef<Range | null>(null);
  /** Last mention query sent to search — pairs async empty results with their query. */
  const lastMentionQueryRef = useRef<string>("");
  /**
   * A mention prefix declared dead (spaced query → zero results, or Escape):
   * while the current query still starts with it, the menu stays closed and
   * no fetches fire. Cleared when the user edits back past it, starts a new
   * mention, or completes a chip.
   */
  const deadMentionPrefixRef = useRef<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isEmpty, setIsEmpty] = useState(value.length === 0);

  const [suggestionMode, setSuggestionMode] = useState<
    "mention" | "command" | null
  >(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filteredCommands, setFilteredCommands] = useState<SuggestionItem[]>(
    [],
  );

  const isActive = status === "streaming" || status === "submitted";
  const hasReadyAttachment = attachments.some((a) => a.status === "ready");
  const canSend =
    (value.trim().length > 0 || hasReadyAttachment) &&
    !isActive &&
    !disabled &&
    !attachmentsUploading;
  const dropEnabled = Boolean(onAddFiles);

  // ── DOM ↔ canonical-string conversion ──

  // External value change → re-render. Skip if the change came from our
  // own onInput (lastEmittedRef matches), which avoids caret jumps mid-
  // typing. On a real external change (clear, edit-substitute), wipe and
  // re-render.
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    if (value === lastEmittedRef.current) return;
    renderValueIntoElement(root, value);
    lastEmittedRef.current = value;
    setIsEmpty(value.length === 0);
    if (value.length === 0) closeSuggestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- closeSuggestions is stable; including it would re-render on every render
  }, [value]);

  // Auto-focus the composer when the side panel opens it with content already
  // in place — e.g. "Ask AI about this page" pre-fills a short opener, so the
  // composer lands ready to type (or send). Scoped to the panel embed so it
  // never steals focus from the app editor; mount-only (the sync effect above
  // has already rendered the value into the DOM by the time this runs).
  useEffect(() => {
    if (!isPanelEmbedSurface() || !value.trim()) return;
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false); // caret at the end, after the opener
      sel.removeAllRanges();
      sel.addRange(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only; value read once to gate initial focus
  }, []);

  // Tab on a database in the @ menu lists its COLUMNS (`@Jobs#`), filtered
  // locally as the user types — a column mention carries that column's
  // header + description to the AI (lib/domain/data/server/column-links.ts).
  // The same drill as the editor's `[[Jobs#` step, sharing its lister.
  const [columnDrill, setColumnDrill] = useState<{
    title: string;
    columns: SuggestionItem[];
    query: string;
  } | null>(null);

  const closeSuggestions = useCallback(() => {
    setSuggestionMode(null);
    setSelectedIndex(0);
    setFilteredCommands([]);
    setColumnDrill(null);
    triggerRangeRef.current = null;
  }, []);

  const emit = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const next = serializeDom(root);
    lastEmittedRef.current = next;
    setIsEmpty(next.length === 0);
    onChange(next);
  }, [onChange]);

  // ── suggestion-trigger detection ──

  // Read the current caret position and walk back inside the same text
  // node looking for the trigger character. If found and properly
  // bounded, returns the trigger info; otherwise returns null.
  const detectActiveTrigger = useCallback(():
    | { kind: "mention" | "command"; query: string; range: Range }
    | null => {
    const root = editorRef.current;
    if (!root) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!range.collapsed) return null;
    if (!root.contains(range.startContainer)) return null;
    if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

    const textNode = range.startContainer as Text;
    const offset = range.startOffset;
    const before = textNode.data.slice(0, offset);

    // Mention: `@query` with whitespace / start-of-node before the @. The
    // query may contain SPACES (owner request 2026-09-02 — multi-word titles
    // like "Test 11" were only reachable via the accidental SQL LIKE `_`
    // wildcard): it runs from a non-space char after the @ to the caret,
    // capped at 64 chars, no second @, no newline. The session's exit ramps
    // are below — a spaced query with zero results, Escape, or a completed
    // chip arms `deadMentionPrefixRef` so prose after a dead mention doesn't
    // reopen the menu on every keystroke.
    const mentionMatch = /(^|\s)@([^\s@][^@\n]{0,63})?$/.exec(before);
    if (mentionMatch && onMentionSearch) {
      const query = mentionMatch[2] ?? "";
      const triggerOffset = offset - query.length - 1;
      const triggerRange = document.createRange();
      triggerRange.setStart(textNode, triggerOffset);
      triggerRange.setEnd(textNode, offset);
      return { kind: "mention", query, range: triggerRange };
    }

    // Command: `/query` only when the `/` is at the very start of the
    // first text node (we don't try to support multi-line "command at
    // line start" since chat inputs are nearly always single-line).
    const isFirstTextNode = root.firstChild === textNode;
    const commandMatch = /^\/([^\s/]*)$/.exec(before);
    if (commandMatch && isFirstTextNode && commandItems.length > 0) {
      const triggerRange = document.createRange();
      triggerRange.setStart(textNode, 0);
      triggerRange.setEnd(textNode, offset);
      return { kind: "command", query: commandMatch[1], range: triggerRange };
    }

    return null;
  }, [commandItems.length, onMentionSearch]);

  // ── input event handler ──

  const handleInput = useCallback(() => {
    emit();
    const trig = detectActiveTrigger();
    if (!trig) {
      if (suggestionMode) closeSuggestions();
      return;
    }
    triggerRangeRef.current = trig.range;
    if (trig.kind === "mention" && columnDrill) {
      // Still inside `@Title#…`: narrow the columns, never search content.
      const prefix = `${columnDrill.title}#`;
      if (trig.query.startsWith(prefix)) {
        setColumnDrill({ ...columnDrill, query: trig.query.slice(prefix.length) });
        setSuggestionMode("mention");
        setSelectedIndex(0);
        return;
      }
      setColumnDrill(null);
    }
    if (trig.kind === "mention") {
      // A dead mention (spaced query that returned nothing, or Escaped)
      // stays closed while the user keeps extending the same text; editing
      // back before the dead prefix revives it.
      const dead = deadMentionPrefixRef.current;
      if (dead !== null && trig.query.startsWith(dead)) {
        if (suggestionMode) closeSuggestions();
        return;
      }
      deadMentionPrefixRef.current = null;
      lastMentionQueryRef.current = trig.query;
      setSuggestionMode("mention");
      setSelectedIndex(0);
      onMentionSearch?.(trig.query);
    } else {
      setSuggestionMode("command");
      setSelectedIndex(0);
      const q = trig.query.toLowerCase();
      setFilteredCommands(
        commandItems.filter(
          (c) =>
            c.label.toLowerCase().includes(q) ||
            c.description?.toLowerCase().includes(q) ||
            // Charters are labeled by their own title, but the user was told
            // the command is "/charter" — so make every charter item match
            // the keyword "charter" (covers /c, /char, /charter). `"charter"
            // .includes("")` is true, so a bare "/" still lists them too.
            (c.contentType === "charter" && "charter".includes(q)),
        ),
      );
    }
  }, [
    closeSuggestions,
    columnDrill,
    commandItems,
    detectActiveTrigger,
    emit,
    onMentionSearch,
    suggestionMode,
  ]);

  // ── suggestion menu plumbing ──

  const drillQuery = columnDrill?.query.trim().toLowerCase() ?? "";
  const suggestionItems =
    suggestionMode === "mention"
      ? columnDrill
        ? columnDrill.columns.filter(
            (column) =>
              !drillQuery ||
              column.label.slice(columnDrill.title.length + 1).toLowerCase().includes(drillQuery),
          )
        : mentionResults
      : filteredCommands;
  const highlighted = suggestionItems[selectedIndex];
  const highlightedIsDatabase =
    suggestionMode === "mention" && !columnDrill && highlighted?.contentType === "data" && !highlighted.row;
  const showMenu = suggestionMode !== null && suggestionItems.length > 0;

  useEffect(() => {
    setSelectedIndex(0);
  }, [mentionResults, filteredCommands]);

  // "Search until results are null" (owner contract for spaced mentions):
  // when a spaced query comes back empty, the mention session ends — the
  // prefix is marked dead so continued prose doesn't reopen it. Single-word
  // queries keep the legacy behavior (menu hides, session continues) since
  // the next character routinely un-empties them.
  useEffect(() => {
    if (suggestionMode !== "mention") return;
    if (mentionResults.length > 0) return;
    const q = lastMentionQueryRef.current;
    if (q.includes(" ")) {
      deadMentionPrefixRef.current = q;
      closeSuggestions();
    }
  }, [mentionResults, suggestionMode, closeSuggestions]);

  const handleSelect = useCallback(
    (item: SuggestionItem) => {
      const root = editorRef.current;
      const triggerRange = triggerRangeRef.current;
      if (!root || !triggerRange) return;

      // Range = trigger char → current caret. Delete it; insert the
      // mention pill (or command insertText) in its place.
      // Chip completes — any dead-prefix state is history.
      deadMentionPrefixRef.current = null;

      const sel = window.getSelection();
      const caretRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      const replaceRange = document.createRange();
      replaceRange.setStart(triggerRange.startContainer, triggerRange.startOffset);
      if (
        caretRange &&
        caretRange.collapsed &&
        root.contains(caretRange.startContainer)
      ) {
        replaceRange.setEnd(caretRange.startContainer, caretRange.startOffset);
      } else {
        replaceRange.setEnd(triggerRange.endContainer, triggerRange.endOffset);
      }
      replaceRange.deleteContents();

      if (suggestionMode === "mention") {
        const finishMention = (resolved: SuggestionItem) => {
          const pill = makeMentionPill(resolved.label, resolved.id);
          replaceRange.insertNode(pill);
          // Trailing space after the pill so the next keystroke isn't
          // glued to the chip.
          const space = document.createTextNode(" ");
          pill.after(space);
          placeCaretAfter(space);
          onMentionInserted?.(resolved);
        };

        if (item.row) {
          // Un-promoted database row (plan Phase 5): no node exists until
          // promotion returns one. The trigger text is already deleted
          // above (synchronously); the pill lands when the resolve settles
          // — `replaceRange` is a live DOM Range, so it maps through any
          // edits made in the gap. Failure inserts the row's title as
          // plain text: intent stays visible, and a sentinel id can never
          // reach the association machinery downstream.
          void (async () => {
            const resolved = onResolveMention
              ? await onResolveMention(item)
              : null;
            if (resolved && !resolved.row) {
              finishMention(resolved);
            } else {
              const text = document.createTextNode(item.label);
              replaceRange.insertNode(text);
              placeCaretAfter(text);
            }
            emit();
            root.focus();
          })();
          closeSuggestions();
          emit();
          root.focus();
          return;
        }

        finishMention(item);
      } else if (item.contentType === "charter") {
        // Attach, don't insert text — the trigger text was already deleted
        // above. The composer chip (below) shows what's attached.
        onAttachCharter?.(item);
      } else {
        const inserted = document.createTextNode(item.insertText ?? item.label);
        replaceRange.insertNode(inserted);
        placeCaretAfter(inserted);
      }

      closeSuggestions();
      emit();
      root.focus();
    },
    [closeSuggestions, emit, onAttachCharter, onMentionInserted, onResolveMention, suggestionMode],
  );

  // Tab on a database: rewrite the typed `@query` to `@Title#` and list the
  // table's columns.
  const drillIntoColumns = useCallback(
    (item: SuggestionItem) => {
      const root = editorRef.current;
      const triggerRange = triggerRangeRef.current;
      if (!root || !triggerRange) return;
      const sel = window.getSelection();
      const caretRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      const replaceRange = document.createRange();
      replaceRange.setStart(triggerRange.startContainer, triggerRange.startOffset);
      if (caretRange && caretRange.collapsed && root.contains(caretRange.startContainer)) {
        replaceRange.setEnd(caretRange.startContainer, caretRange.startOffset);
      } else {
        replaceRange.setEnd(triggerRange.endContainer, triggerRange.endOffset);
      }
      replaceRange.deleteContents();
      const typed = document.createTextNode(`@${item.label}#`);
      replaceRange.insertNode(typed);
      placeCaretAfter(typed);
      const nextTrigger = document.createRange();
      nextTrigger.setStart(typed, 0);
      nextTrigger.setEnd(typed, typed.data.length);
      triggerRangeRef.current = nextTrigger;
      setColumnDrill({ title: item.label, columns: [], query: "" });
      setSelectedIndex(0);
      emit();
      void listDatabaseColumnAnchors({ id: item.id, title: item.label, contentType: "data" }, "")
        .then((anchors) =>
          setColumnDrill((current) =>
            current && current.title === item.label
              ? {
                  ...current,
                  columns: (anchors ?? []).map((anchor) => ({
                    id: anchor.anchor,
                    label: `${item.label}#${anchor.label}`,
                    description: anchor.detail,
                    contentType: "data-column",
                  })),
                }
              : current,
          ),
        )
        .catch(() => setColumnDrill(null));
    },
    [emit],
  );

  // ── submit / keyboard ──

  const handleSubmit = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      if (canSend) {
        closeSuggestions();
        onSubmit();
      }
    },
    [canSend, onSubmit, closeSuggestions],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (showMenu) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedIndex((prev) =>
            prev < suggestionItems.length - 1 ? prev + 1 : 0,
          );
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedIndex((prev) =>
            prev > 0 ? prev - 1 : suggestionItems.length - 1,
          );
          return;
        }
        if (e.key === "Tab" && !e.shiftKey && highlightedIsDatabase && highlighted) {
          e.preventDefault();
          drillIntoColumns(highlighted);
          return;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          if (suggestionItems[selectedIndex]) {
            handleSelect(suggestionItems[selectedIndex]);
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          // Escaping a mention kills the session for this prefix — without
          // this, the very next keystroke re-triggers the menu.
          if (suggestionMode === "mention" && lastMentionQueryRef.current) {
            deadMentionPrefixRef.current = lastMentionQueryRef.current;
          }
          closeSuggestions();
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
        return;
      }
      // Shift+Enter: insert a newline (contenteditable default is a
      // <div> on Chrome / <br> elsewhere — we force <br> for consistency
      // and to keep serialization simple).
      if (e.key === "Enter" && e.shiftKey) {
        e.preventDefault();
        insertLineBreakAtCaret();
        emit();
      }
    },
    [
      showMenu,
      suggestionMode,
      suggestionItems,
      selectedIndex,
      handleSelect,
      closeSuggestions,
      handleSubmit,
      emit,
      highlighted,
      highlightedIsDatabase,
      drillIntoColumns,
    ],
  );

  // ── paste: strip formatting, keep plain text ──

  // ⌘/Ctrl+click on a mention pill opens the mentioned content (same as the
  // pills in sent messages, which open on plain click). Plain click keeps
  // its editing meaning — caret placement beside the pill — so a modifier
  // is required here, mirroring the editor's link convention.
  const handleEditorClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      const pill = target?.closest?.("[data-mention]") as HTMLElement | null;
      if (!pill || !editorRef.current?.contains(pill)) return;
      const id = pill.dataset.id;
      // A column mention names part of a table, not a content node.
      if (!id || parseColumnAnchor(id)) return;
      e.preventDefault();
      useContentStore
        .getState()
        .setSelectedContentId(id, { title: pill.dataset.label ?? null });
    },
    [],
  );

  // Copy/cut put the canonical `@[Title](id)` on the clipboard so a mention
  // survives the round trip (see selectionToCanonical). Cut then deletes the
  // selection through the browser and re-serializes via handleInput.
  const handleCopyOrCut = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      const root = editorRef.current;
      if (!root) return;
      const canonical = selectionToCanonical(root);
      if (canonical == null) return;
      e.clipboardData.setData("text/plain", canonical);
      e.preventDefault();
      if (e.type === "cut") {
        document.execCommand("delete");
        handleInput();
      }
    },
    [handleInput],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      // OS-file paste → attachment intake.
      if (onAddFiles) {
        const files = Array.from(e.clipboardData.files);
        if (files.length > 0) {
          e.preventDefault();
          onAddFiles(files);
          return;
        }
      }
      // Tree-clipboard paste (owner spec 2026-08-10): a copied tree item
      // carries a wiki-link html flavor — paste it as an @-mention pill (the
      // chat's wikilink), same as dropping the node from the tree.
      const html = e.clipboardData.getData("text/html");
      if (html && html.includes('data-type="wiki-link"')) {
        const root = editorRef.current;
        const spans = new DOMParser()
          .parseFromString(html, "text/html")
          .querySelectorAll('span[data-type="wiki-link"][data-target-id]');
        if (root && spans.length > 0) {
          e.preventDefault();
          const sel = window.getSelection();
          const atCaret =
            sel && sel.rangeCount > 0 && root.contains(sel.anchorNode);
          spans.forEach((s) => {
            const id = s.getAttribute("data-target-id") ?? "";
            const title =
              s.getAttribute("data-target-title") || s.textContent || id;
            const pill = makeMentionPill(title, id);
            if (atCaret && sel) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              range.insertNode(pill);
            } else {
              appendToRoot(root, pill);
            }
            const space = document.createTextNode(" ");
            pill.after(space);
            placeCaretAfter(space);
          });
          root.focus();
          emit();
          return;
        }
      }
      const text = e.clipboardData.getData("text/plain");
      if (text === "") return;
      e.preventDefault();
      insertPlainTextAtCaret(text);
      emit();
    },
    [emit, onAddFiles],
  );

  // ── file drop ──

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (!onAddFiles) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) onAddFiles(files);
    },
    [onAddFiles],
  );

  // ── tree-node drop (react-dnd) ──

  const insertTreeNodeMention = useCallback(
    (item: ArboristDragItem) => {
      const root = editorRef.current;
      if (!root) return;
      const stored = useTreeDragStore.getState().draggingNode;
      const node =
        stored && stored.id === item.id
          ? stored
          : { id: item.id, title: item.id, contentType: "unknown" };
      useTreeDragStore.getState().setDraggingNode(null);

      const pill = makeMentionPill(node.title, node.id);
      const space = document.createTextNode(" ");
      appendToRoot(root, pill);
      pill.after(space);
      placeCaretAfter(space);
      root.focus();
      emit();
    },
    [emit],
  );

  const [{ isOverTree }, treeDropRef] = useDrop<
    ArboristDragItem,
    void,
    { isOverTree: boolean }
  >(
    () => ({
      accept: ARBORIST_DRAG_TYPE,
      drop: (item) => insertTreeNodeMention(item),
      collect: (monitor) => ({
        isOverTree: monitor.isOver() && monitor.canDrop(),
      }),
    }),
    [insertTreeNodeMention],
  );

  const handlePickFiles = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  // A tree-picker pick = a tree drop: the same pill, the same place. The
  // picker stays open so several files can be added in one visit; outside
  // click / Escape closes it.
  const insertPickedTarget = useCallback(
    (target: PickerTarget) => {
      const root = editorRef.current;
      if (!root) return;
      const pill = makeMentionPill(target.title, target.id);
      const space = document.createTextNode(" ");
      appendToRoot(root, pill);
      pill.after(space);
      placeCaretAfter(space);
      root.focus();
      emit();
    },
    [emit],
  );

  return (
    <form
      onSubmit={handleSubmit}
      className={
        ledger
          ? cn(ledgerStyles.composer, "pb-3 pl-3 pr-4 pt-1 md:pb-5 md:pl-[22px] md:pr-8")
          : "border-t border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-black/20 p-2"
      }
    >
      {/* Browser side-panel only: attach the current page to the chat. Its own
          element above the input, self-contained (store-driven, renders null
          off-panel) so it stays out of the shared composer's CSS. onAddFiles
          lets its screenshot button ride the normal attachment path. */}
      <PanelPageContextBar
        onAddFiles={onAddFiles}
        supportsImages={supportsImages}
      />
      <div
        ref={treeDropRef as unknown as React.Ref<HTMLDivElement>}
        className={cn(
          "relative transition-colors",
          ledger
            ? "rounded-md"
            : "rounded-xl border bg-white/70 dark:bg-white/[0.04]",
          isDragging || isOverTree
            ? "border-emerald-400/60 ring-1 ring-emerald-400/30"
            : !ledger &&
                "border-black/10 focus-within:border-black/25 focus-within:ring-1 focus-within:ring-black/10 dark:border-white/10 dark:focus-within:border-white/25 dark:focus-within:ring-white/10",
        )}
        onDragOver={
          dropEnabled
            ? (e) => {
                if (!Array.from(e.dataTransfer.types ?? []).includes("Files")) return;
                e.preventDefault();
                setIsDragging(true);
              }
            : undefined
        }
        onDragLeave={dropEnabled ? () => setIsDragging(false) : undefined}
        onDrop={dropEnabled ? handleDrop : undefined}
      >
        {showMenu && (
          <ChatSuggestionMenu
            items={suggestionItems}
            selectedIndex={selectedIndex}
            onSelect={handleSelect}
            mode={suggestionMode!}
            header={columnDrill ? `Columns of ${columnDrill.title}` : undefined}
            footer={
              columnDrill
                ? "AI reads the mentioned column's description"
                : highlightedIsDatabase
                  ? "Tab — mention a column · AI reads its description"
                  : undefined
            }
          />
        )}

        {/* Active charter chip (AI v3.2 T3; charter vocabulary P0a), and the
            quest this thread is writing into. The quest chip has no dismiss:
            the charter is a CHOICE the user can revoke, while the quest is a
            FACT about what this conversation has already written — hiding it
            would not unwrite the rows. Clicking opens the ledger. */}
        {(activeCharter || activeQuest) && (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
            {activeQuest && (
              // The pin opens the quest's ROW database (owner, 2026-09-22 —
              // it used to open the long log note); the log stays one
              // click away on its own small affordance.
              <span className="inline-flex items-stretch rounded-md border border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300">
                <button
                  type="button"
                  onClick={() => {
                    const target = activeQuest.questLedgerNodeId ?? activeQuest.ledgerNodeId;
                    if (target) onOpenQuestLedger?.(target);
                  }}
                  disabled={!activeQuest.questLedgerNodeId && !activeQuest.ledgerNodeId}
                  title={
                    activeQuest.questLedgerNodeId
                      ? `Open the ${activeQuest.title} quest ledger (rows)`
                      : activeQuest.ledgerNodeId
                        ? `Open the ${activeQuest.title} quest log`
                        : activeQuest.title
                  }
                  className="inline-flex items-center gap-1.5 rounded-l-md px-2 py-1 transition-colors enabled:hover:bg-emerald-500/20"
                >
                  <ListChecks className="h-3 w-3 shrink-0" />
                  <span className="truncate max-w-[160px]">{activeQuest.title}</span>
                  <span className="text-emerald-600/70 dark:text-emerald-400/70">
                    · {activeQuest.itemsRecorded}{" "}
                    {activeQuest.itemsRecorded === 1 ? "item" : "items"}
                  </span>
                </button>
                {activeQuest.questLedgerNodeId && activeQuest.ledgerNodeId && (
                  <button
                    type="button"
                    onClick={() => onOpenQuestLedger?.(activeQuest.ledgerNodeId!)}
                    title={`Open the ${activeQuest.title} quest log (narrative)`}
                    aria-label="Open the quest log"
                    className="inline-flex items-center rounded-r-md border-l border-emerald-500/30 px-1.5 text-emerald-600/70 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400/70"
                  >
                    log
                  </button>
                )}
              </span>
            )}
            {activeCharter && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-[11px] text-indigo-700 dark:text-indigo-300">
              {/* The label is its own button, a SIBLING of the detach button
                  rather than its parent — nesting them would be invalid, and
                  the X would open the charter on its way to dismissing it. */}
              <button
                type="button"
                onClick={() => onOpenCharter?.(activeCharter.id)}
                title={`Open ${activeCharter.title}`}
                className="inline-flex items-center gap-1.5 min-w-0 rounded-sm transition-colors hover:text-indigo-900 dark:hover:text-indigo-100"
              >
                <ScrollText className="h-3 w-3 shrink-0" />
                <span className="truncate max-w-[160px]">{activeCharter.title}</span>
                {activeCharter.phaseCount > 0 && (
                  <span className="text-indigo-500/70 dark:text-indigo-400/70">
                    · Phase {Math.min(activeCharter.phaseIndex + 1, activeCharter.phaseCount)}/
                    {activeCharter.phaseCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={onDetachCharter}
                aria-label="Detach charter"
                className="shrink-0 text-indigo-500/70 hover:text-red-400 transition-colors"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
            )}
          </div>
        )}

        {/* Attachment chips */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
            {attachments.map((a) => (
              <AttachmentChip
                key={a.id}
                attachment={a}
                modelCanSee={supportsImages}
                onRemove={() => onRemoveAttachment?.(a.id)}
              />
            ))}
          </div>
        )}

        {/* Contenteditable composer.
            - `data-placeholder` paired with the CSS `:empty:before`
              pattern shows the placeholder when truly empty.
            - `whitespace-pre-wrap` preserves newlines from Shift+Enter.
            - `max-h-[160px] overflow-y-auto` mirrors the textarea's cap. */}
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          // Stays editable while a reply streams, so the next message can be
          // drafted. Sending waits for the reply (`canSend`).
          contentEditable={!disabled}
          suppressContentEditableWarning
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCopy={handleCopyOrCut}
          onCut={handleCopyOrCut}
          onClick={handleEditorClick}
          data-placeholder={placeholder}
          className={cn(
            "scrollbar-hide block w-full max-h-[160px] min-h-[36px] overflow-y-auto whitespace-pre-wrap break-words",
            "bg-transparent pt-2.5 pb-1",
            ledger ? cn(ledgerStyles.writingLine, "mb-1.5 text-[15px] text-ink") : "px-3 text-sm text-ink",
            "focus:outline-none",
            disabled && "opacity-50 cursor-not-allowed",
            isEmpty &&
              "before:content-[attr(data-placeholder)] before:text-ink-muted before:pointer-events-none",
          )}
        />

        {/* Footer row — picker / voice / submit */}
        <div className={cn("flex items-center gap-1 pb-1.5 pt-0.5", !ledger && "px-1.5")}>
          {/* The leading control rail (model picker, target/output chips,
              pin toggle, expand) crowds in a narrow sidebar — scroll it
              horizontally instead of clipping controls off the edge.
              BACKLOG: condense this rail (see BACKLOG.md 2026-07-25). */}
          <div className="flex-1 min-w-0 flex items-center overflow-x-auto scrollbar-hide">
            {footerLeading}
          </div>
          {treePick && (
            <>
              <button
                type="button"
                onClick={(e) => setTreePickAnchor((open) => (open ? null : e.currentTarget))}
                disabled={disabled}
                title="Add notes, folders or databases from your tree"
                aria-label="Add content from the tree"
                aria-haspopup="dialog"
                aria-expanded={treePickAnchor !== null}
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors",
                  FOCUS_RING,
                  treePickAnchor ? "surface-selected text-ink" : `text-ink-muted ${HOVER_WASH}`,
                  disabled && "cursor-not-allowed opacity-50",
                )}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              {treePickAnchor && (
                <ContentTreePicker
                  anchorEl={treePickAnchor}
                  onPick={insertPickedTarget}
                  onClose={() => setTreePickAnchor(null)}
                  searchPlaceholder="Search notes, folders, databases…"
                />
              )}
            </>
          )}
          {onAddFiles && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.heic,.heif,image/heic,image/heif,audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,application/pdf,.pdf,text/plain,text/markdown,text/csv,application/json,.md,.markdown,.csv,.json,.txt,.log"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) onAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={handlePickFiles}
                title={
                  supportsImages
                    ? "Attach images or text files"
                    : "Attach files — this model can't see images, so their text is read on your device and sent instead"
                }
                aria-label="Attach files"
                className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors", HOVER_WASH, FOCUS_RING)}
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {!ledger && (
            <button
              type="button"
              disabled
              title="Speech input (coming soon)"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors cursor-not-allowed disabled:opacity-50"
            >
              <Mic className="h-3.5 w-3.5" />
            </button>
          )}
          {ledger ? (
            // Keyed so Stop and Send are different elements: a Stop click must
            // never turn into a submit of the draft underneath it.
            <button
              key={isActive ? "stop" : "send"}
              type={isActive ? "button" : "submit"}
              onClick={isActive ? onStop : undefined}
              disabled={!isActive && !canSend}
              title={isActive ? "Stop generation" : "Send message"}
              className={cn(
                "ml-1 shrink-0 rounded-md border px-3.5 py-1 text-[13px] font-medium transition-colors",
                FOCUS_RING,
                isActive || canSend
                  ? cn("border-current text-ink-brand", HOVER_WASH)
                  : "cursor-not-allowed border-edge text-ink-muted",
              )}
            >
              {isActive ? "Stop" : "Send"}
            </button>
          ) : isActive ? (
            <button
              key="stop"
              type="button"
              onClick={onStop}
              title="Stop generation"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30 transition-colors"
            >
              <Square className="h-3 w-3" fill="currentColor" />
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              disabled={!canSend}
              title="Send message"
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors",
                canSend
                  ? "bg-primary-fill text-primary-foreground hover:opacity-90"
                  : "bg-wash-1 text-ink-muted cursor-not-allowed",
              )}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

// ───────────────────────── DOM helpers ─────────────────────────

/**
 * Copy/cut the SELECTION as canonical text (owner, 2026-09-22): the browser
 * copies a pill's visible label, so pasting a copied mention gave back the
 * file name and lost the reference. Serializing the selected fragment with
 * the same walker the submit path uses puts `@[Title](id)` on the clipboard,
 * and the paste handler already revives that form as a pill — so a mention
 * now round-trips within the composer, across chats, and across tabs.
 * Plain text only; the fragment is serialized, never the whole editor.
 */
export function selectionToCanonical(root: HTMLElement): string | null {
  const selection = typeof window !== "undefined" ? window.getSelection() : null;
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const fragment = range.cloneContents();
  const holder = document.createElement("div");
  holder.appendChild(fragment);
  return serializeDom(holder);
}

/** Walk the editor root and produce the canonical `@[Title](id)` string. */
function serializeDom(root: HTMLElement): string {
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.mention) {
      const id = el.dataset.id ?? "";
      const label = el.dataset.label ?? "";
      out += `@[${label}](${id})`;
      return;
    }
    if (el.tagName === "BR") {
      out += "\n";
      return;
    }
    for (const child of Array.from(el.childNodes)) walk(child);
  };
  for (const child of Array.from(root.childNodes)) walk(child);
  return out;
}

/** Render a canonical string into a contenteditable root. */
function renderValueIntoElement(root: HTMLElement, value: string) {
  root.replaceChildren();
  if (!value) return;
  let cursor = 0;
  const re = new RegExp(MENTION_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) {
    if (match.index > cursor) {
      appendTextWithBreaks(root, value.slice(cursor, match.index));
    }
    root.appendChild(makeMentionPill(match[1], match[2]));
    cursor = match.index + match[0].length;
  }
  if (cursor < value.length) {
    appendTextWithBreaks(root, value.slice(cursor));
  }
}

function appendTextWithBreaks(root: HTMLElement, text: string) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) root.appendChild(document.createElement("br"));
    if (lines[i].length > 0) {
      root.appendChild(document.createTextNode(lines[i]));
    }
  }
}

function makeMentionPill(label: string, id: string): HTMLElement {
  const span = document.createElement("span");
  span.dataset.mention = "1";
  span.dataset.id = id;
  span.dataset.label = label;
  span.contentEditable = "false";
  // Opened via ⌘/Ctrl+click (see handleEditorClick) — advertise it on hover.
  span.title = `${label} — ${OPEN_MODIFIER_LABEL}+click to open`;
  span.className =
    // text-blue-200 on the light composer was near-invisible (owner
    // report, 2026-08-27) — the pill now carries both themes.
    "inline-flex items-center align-baseline rounded-md border border-blue-500/40 bg-blue-500/15 px-1.5 py-0.5 text-blue-700 dark:border-blue-500/30 dark:text-blue-200 text-xs font-medium leading-tight mx-0.5 transition-colors hover:bg-blue-500/25";
  span.textContent = `@${label}`;
  return span;
}

/**
 * Put the caret right after `node` and keep it visible.
 *
 * Browsers scroll a scrollable contenteditable to follow the caret only for
 * NATIVE edits (typing). A caret placed through `Selection.addRange` — every
 * programmatic insert here: Shift+Enter's <br>, pasted text, mention pills
 * from the menu, a tree drop, the "+" picker — stays wherever it lands, so
 * once the composer hits its max height a new line sat below the clip
 * (owner report, 2026-11-07; pre-existing in every chat surface).
 */
function placeCaretAfter(node: Node) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  // A collapsed range between two nodes has no box to measure. When a text
  // node follows (the <br> sentinel, a trailing space), anchor at its start
  // instead — the same caret position, but one the browser can locate.
  const next = node.nextSibling;
  if (next && next.nodeType === Node.TEXT_NODE) range.setStart(next, 0);
  else range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  scrollCaretIntoView(node, range);
}

/** Scroll the composer (the nearest scrollable textbox) so the caret's line is inside it. */
function scrollCaretIntoView(anchor: Node, range: Range) {
  const start = anchor.nodeType === Node.ELEMENT_NODE ? (anchor as Element) : anchor.parentElement;
  const root = start?.closest<HTMLElement>('[role="textbox"]');
  if (!root) return;
  let rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0 && anchor.nodeType === Node.ELEMENT_NODE) {
    // Range at an element boundary measures as nothing; the element's own
    // line box (a <br> or a pill) is where the caret is.
    rect = (anchor as Element).getBoundingClientRect();
  }
  if (rect.width === 0 && rect.height === 0) {
    // Nothing measurable (empty line at the very end) — the end is the only
    // place a fresh insert can be.
    root.scrollTop = root.scrollHeight;
    return;
  }
  const box = root.getBoundingClientRect();
  const pad = 6;
  if (rect.bottom > box.bottom - pad) {
    root.scrollTop += rect.bottom - (box.bottom - pad);
  } else if (rect.top < box.top + pad) {
    root.scrollTop -= box.top + pad - rect.top;
  }
}

function appendToRoot(root: HTMLElement, node: Node) {
  // If there's an existing caret, prefer inserting there; else append.
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0);
    if (root.contains(range.startContainer)) {
      range.deleteContents();
      range.insertNode(node);
      return;
    }
  }
  root.appendChild(node);
}

function insertLineBreakAtCaret() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const br = document.createElement("br");
  range.insertNode(br);
  // Sentinel text node so the caret is visible after a trailing <br>.
  const sentinel = document.createTextNode("​");
  br.after(sentinel);
  placeCaretAfter(br);
}

/**
 * Insert pasted text at the caret, reviving `@[Title](id)` tokens as pills.
 *
 * The composer's canonical value already IS text plus those tokens, and the
 * renderer turns them into pills — but only on a full re-render. A paste
 * inserts DOM directly, so without this a mention copied out of one chat and
 * pasted into another arrives as literal `@[Job Opportunities Library](4974…)`
 * characters: still a working reference on send, but unreadable in the
 * composer and impossible to tell from prose the user typed (owner report,
 * 2026-09-17).
 *
 * Same treatment the wiki-link HTML flavor already gets in `handlePaste` —
 * this extends it to the plain-text path, which is what a chat-to-chat copy
 * produces.
 */
function insertPlainTextAtCaret(text: string) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  let last: Node | null = null;

  const insert = (node: Node) => {
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    last = node;
  };

  /** One line's worth of text, with mention tokens promoted to pills. */
  const insertLine = (line: string) => {
    const re = new RegExp(MENTION_RE.source, "g");
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) {
      if (match.index > cursor) {
        insert(document.createTextNode(line.slice(cursor, match.index)));
      }
      insert(makeMentionPill(match[1], match[2]));
      cursor = match.index + match[0].length;
    }
    if (cursor < line.length) {
      insert(document.createTextNode(line.slice(cursor)));
    }
  };

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) insert(document.createElement("br"));
    if (lines[i].length > 0) insertLine(lines[i]);
  }
  if (last) placeCaretAfter(last);
}

// ───────────────────── attachment chip ─────────────────────

function AttachmentChip({
  attachment,
  modelCanSee,
  onRemove,
}: {
  attachment: ChatAttachment;
  /** False when the selected model can't see images (D18). */
  modelCanSee: boolean;
  onRemove: () => void;
}) {
  const { name, kind, status, url, error } = attachment;
  const isImage = kind === "image";
  const textHint = isImage && !modelCanSee && status === "ready" ? imageTextHint(attachment) : null;
  return (
    <div
      className={cn(
        "group/att relative flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] max-w-[180px]",
        status === "error"
          ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
          : "border-black/10 bg-black/[0.04] text-gray-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-gray-300",
      )}
      title={error || name}
    >
      {status === "uploading" ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-gray-400" />
      ) : isImage && url ? (
        // eslint-disable-next-line @next/next/no-img-element -- ephemeral composer preview, not page content
        <img
          src={url}
          alt={name}
          onClick={() =>
            useImagePreviewStore
              .getState()
              .open([{ src: url, alt: name, downloadUrl: url }])
          }
          title="Preview image"
          className="h-5 w-5 shrink-0 cursor-zoom-in rounded object-cover"
        />
      ) : (
        <FileText className="h-3.5 w-3.5 shrink-0 text-gray-400" />
      )}
      {/* The thumbnail was openable but the NAME was not, which is the larger
          target and the one people aim at. Both now open the same thing: a
          preview for images, the file itself for anything else. Still plain
          text while uploading or on error, when there is nothing to open. */}
      {url && status !== "uploading" ? (
        <button
          type="button"
          onClick={() =>
            isImage
              ? useImagePreviewStore
                  .getState()
                  .open([{ src: url, alt: name, downloadUrl: url }])
              : window.open(url, "_blank", "noopener,noreferrer")
          }
          title={isImage ? "Preview image" : `Open ${name}`}
          className="min-w-0 truncate rounded-sm text-left transition-colors hover:text-gray-900 dark:hover:text-gray-100"
        >
          {name}
        </button>
      ) : (
        <span className="truncate">{name}</span>
      )}
      {textHint && (
        // D18: this model can't see the image — the hover says what it gets instead.
        <span
          title={textHint.title}
          aria-label={textHint.title}
          data-image-text-hint={attachment.ocrStatus ?? "pending"}
          className="flex shrink-0 cursor-help items-center gap-0.5 rounded bg-amber-500/15 px-1 py-px text-[10px] font-medium text-amber-700 dark:text-amber-300"
        >
          {attachment.ocrStatus === "done" || attachment.ocrStatus === "failed" ? (
            <ScanText className="h-3 w-3" />
          ) : (
            <Loader2 className="h-3 w-3 animate-spin" />
          )}
          {textHint.label}
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${name}`}
        className="shrink-0 text-gray-500 hover:text-red-400 transition-colors"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
