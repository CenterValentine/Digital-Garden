/**
 * MarkdownEditor Component
 *
 * TipTap-based rich text editor for note editing.
 * Features:
 * - WYSIWYG editing with StarterKit extensions
 * - Syntax-highlighted code blocks
 * - Auto-save with debouncing
 * - Unsaved changes tracking
 */

"use client";

import { useEditor, EditorContent } from "@tiptap/react";
import type { SaveMeta } from "@/lib/domain/content/save-meta";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { getEditorExtensions, getViewerExtensions } from "@/lib/domain/editor/extensions-client";
import type { WikiLinkClickTarget } from "@/lib/domain/editor/extensions/wiki-link";
import type { JSONContent } from "@tiptap/core";
import { LinkDialog } from "./LinkDialog";
import { AiImageGenDialog } from "@/components/content/ai/AiImageGenDialog";
import { BubbleMenu } from "./BubbleMenu";
import { TemplatePicker } from "./TemplatePicker";
import { SnippetPicker } from "./SnippetPicker";
import { MoveSelectionPicker } from "./MoveSelectionPicker";
import { TableBubbleMenu } from "./TableBubbleMenu";
import { ImageBubbleMenu } from "./ImageBubbleMenu";
import { extractOutline, type OutlineHeading } from "@/lib/domain/content/outline-extractor";
import { useViewportMemory } from "@/lib/domain/content/use-viewport-memory";
import {
  MAX_CARET_RESTORE_FRAMES,
  boundCollaborationDocument,
  captureRecreationCaret,
  resolveRecreationCaret,
  type RecreationCaret,
} from "@/lib/domain/editor/recreation-caret";
import { computeHeadingIds } from "@/lib/domain/content/heading-ids";
import { expandFoldsContaining } from "@/lib/domain/editor/extensions/heading-fold";
import { markdownPasteToTiptap } from "@/lib/domain/content/markdown";
import {
  isLikelyMarkdown,
  isProseMirrorClipboardHtml,
  isMarkdownPasteHintDismissed,
  dismissMarkdownPasteHint,
  isMarkdownPasteAutoFormat,
  setMarkdownPasteAutoFormat,
} from "@/lib/domain/content/markdown-detect";
import { MarkdownPasteToast } from "./MarkdownPasteToast";
import { clientLogger } from "@/lib/core/logger/client";
import { uploadImage } from "@/lib/domain/editor/hooks/use-image-upload";
import { useInTextMediaTracker } from "@/lib/domain/editor/hooks/use-in-text-media-tracker";
import {
  dropForeignEditorDrag,
  foreignEditorDrag,
  isForeignEditorDropOn,
  recordEditorDrag,
  usePendingDragRemovals,
} from "@/lib/domain/editor/hooks/use-cross-editor-drag";
import { useEditorDragStore } from "@/state/editor-drag-store";
import { pasteImageAsText } from "@/lib/features/ocr/editor-ocr";
import {
  handleAiPasteChord,
  handlePasteAsTextChord,
  installPasteModifierTracker,
  isAiPasteChord,
  isPasteAsText,
  isPasteAsTextChord,
  notePasteEvent,
} from "@/lib/features/ocr/paste-modifier";
import { isImageUrl } from "@/lib/domain/editor/utils/image-url";
import { useEditorInstanceStore } from "@/state/editor-instance-store";
import { useSettingsStore } from "@/state/settings-store";
import { useContextMenuStore } from "@/state/context-menu-store";
import { useTemplateStore } from "@/state/template-store";
import { useSnippetStore } from "@/state/snippet-store";
import { toast } from "sonner";
import { setPendingDiagramCreate } from "@/lib/domain/editor/extensions/blocks/pending-diagram-creates";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import type {
  CollaborationRuntimeHandle,
  CollaborationUser,
} from "@/lib/domain/collaboration/runtime";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import {
  hasMeaningfulTipTapContent,
  ydocHasMeaningfulDefaultContent,
} from "@/lib/domain/collaboration/content-safety";
import { dropPoint } from "@tiptap/pm/transform";
import type { NodeSelection } from "@tiptap/pm/state";
import type { Slice } from "@tiptap/pm/model";

interface RemoteCollaborator extends CollaborationUser {
  clientId: number;
}

interface CollaborationCursorLabel extends RemoteCollaborator {
  left: number;
  top: number;
}

// Module-load marker so we can verify the next/dynamic code-split is
// actually deferring editor JS evaluation. This top-level call fires
// the instant the module is parsed, which differs from "MarkdownEditor
// component renders" — modules can be parsed eagerly via preload and
// then sit dormant until first render.
//
// Compare ms_since_nav in this event against [page:hydrated]. If this
// fires AFTER hydration, the dynamic import is doing its job. If
// BEFORE, the editor module is still in the initial bundle and the
// split isn't taking effect.
if (typeof window !== "undefined") {
  clientLogger.info({
    layer: "editor",
    event: "module:evaluated",
    summary: "MarkdownEditor module evaluated",
    attrs: { ms_since_nav: Math.round(performance.now()) },
  });
}

interface EditorImageAttrs {
  src: string;
  alt?: string;
  contentId?: string | null;
  source?: string;
  uploading?: boolean;
}

function remoteCollaboratorsFromProvider(
  provider: HocuspocusProvider | null,
  document: Y.Doc | null
): RemoteCollaborator[] {
  const states = provider?.awareness?.getStates();
  if (!states || !document) return [];

  return Array.from(states.entries())
    .filter(([clientId]) => clientId !== document.clientID)
    .filter(([, state]) => state.activeSurfaceCount !== 0)
    .map(([clientId, state]) => {
      const user = state.user as Partial<CollaborationUser> | undefined;
      return {
        clientId,
        id: user?.id,
        name: user?.name?.trim() || `Collaborator ${clientId}`,
        email: user?.email ?? null,
        color: user?.color || "#c4a15a",
      };
    });
}

function collaboratorsKey(collaborators: RemoteCollaborator[]): string {
  return collaborators
    .map((collaborator) => collaborator.clientId)
    .sort((a, b) => a - b)
    .join(",");
}

function cursorLabelsKey(labels: CollaborationCursorLabel[]): string {
  return labels
    .map((label) => `${label.clientId}:${Math.round(label.left)}:${Math.round(label.top)}`)
    .sort()
    .join("|");
}

export interface EditorStats {
  /** Word count */
  words: number;
  /** Character count (including spaces) */
  characters: number;
  /** Character count (excluding spaces) */
  charactersWithoutSpaces: number;
}

export interface MarkdownEditorProps {
  /** Content ID this editor is bound to — used to prevent cross-document saves */
  contentId?: string;
  /** Human-readable content title for collaboration warnings */
  title?: string;
  /** Parent folder ID — used for referenced content (image uploads) placement */
  parentId?: string | null;
  /** Initial content in TipTap JSON format */
  content: JSONContent;
  /** Callback when content changes */
  onChange?: (content: JSONContent) => void;
  /**
   * Callback for auto-save (debounced). The optional `meta` argument carries
   * user-intent signals the editor observes locally — most importantly,
   * `userInitiated` is true when there was a recent user gesture (keystroke,
   * paste, drop, non-remote ProseMirror transaction) preceding the save. The
   * content PATCH route uses this to differentiate deliberate user writes
   * from app-state writes (editor mount race auto-saves), bypassing the
   * shrink-refusal guard for the former. `secondsSinceInput` is reported
   * for telemetry — helps calibrate the recency window over time.
   */
  onSave?: (content: JSONContent, meta?: SaveMeta) => Promise<void>;
  /** Callback when editor stats change */
  onStatsChange?: (stats: EditorStats) => void;
  /** Callback when outline changes (headings extracted) */
  onOutlineChange?: (outline: OutlineHeading[]) => void;
  /** Callback when a wiki-link is clicked */
  onWikiLinkClick?: (target: WikiLinkClickTarget) => void;
  /** Fetch notes for wiki-link autocomplete */
  fetchNotesForWikiLink?: (query: string) => Promise<Array<{ id: string; title: string; slug: string; contentType?: string; row?: { rowId: string; tableId: string; tableTitle: string } }>>;
  /** Promote an un-promoted database-row suggestion to a node (plan Phase 5) */
  promoteRowForWikiLink?: (row: { rowId: string; tableId: string }) => Promise<{ contentId: string } | null>;
  /** Callback when a tag is clicked */
  onTagClick?: (tagId: string, tagName: string) => void;
  /** Fetch tags for tag autocomplete */
  fetchTags?: (query: string) => Promise<Array<{ id: string; name: string; slug: string; color: string | null; usageCount: number }>>;
  /** Create a new tag */
  createTag?: (tagName: string) => Promise<{ id: string; name: string; slug: string; color: string | null; usageCount: number }>;
  /** Callback when a tag is selected from autocomplete */
  onTagSelect?: (tag: { id: string; name: string; slug: string; color: string | null }) => void;
  /** Fetch people for @ mention autocomplete */
  fetchPeopleMentions?: (query: string) => Promise<Array<{ id: string; personId: string; label: string; slug: string; email: string | null; phone: string | null; avatarUrl: string | null }>>;
  /** Callback when a person mention is clicked */
  onPersonMentionClick?: (personId: string) => void;
  /** Auto-save delay in milliseconds */
  autoSaveDelay?: number;
  /** Read-only mode */
  editable?: boolean;
  /** Opt-in Hocuspocus/Yjs collaboration mode. Disabled by default. */
  collaborationEnabled?: boolean;
  /** Shared workspace-aware collaboration runtime. The editor never owns runtime infrastructure. */
  collaborationRuntime?: CollaborationRuntimeHandle | null;
  /** Callback when collaborative sync state changes */
  onCollaborationSyncChange?: (sync: {
    isSaving: boolean;
    hasUnsavedChanges: boolean;
    lastSaved?: Date;
  }) => void;
  /** Compact mode for secondary/embedded editors (less padding, smaller prose) */
  compact?: boolean;
  /**
   * Note Window nesting depth. 0 (default) for top-level editors; a Note
   * Window NodeView passes depth + 1 into its nested editor so inner
   * windows render collapsed/chipped instead of recursing freely.
   */
  noteWindowDepth?: number;
  /** Windowed target ids above this editor (Note Window cycle guard). */
  noteWindowAncestorTargetIds?: string[];
  /** Edge-to-edge mode for the browser-extension iframe note surface */
  edgeToEdge?: boolean;
  /** Placeholder text when editor is empty */
  placeholder?: string;
  /** Custom class name */
  className?: string;
}

/** Inside a chat block (ChatWindowNodeView), whose events are the chat's own. */
function isInChatBlock(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".block-chat-window-mount") !== null;
}

export function MarkdownEditor({
  contentId,
  parentId,
  content,
  onChange,
  onSave,
  onStatsChange,
  onOutlineChange,
  onWikiLinkClick,
  fetchNotesForWikiLink,
  promoteRowForWikiLink,
  onTagClick,
  fetchTags,
  createTag,
  onTagSelect,
  fetchPeopleMentions,
  onPersonMentionClick,
  autoSaveDelay = 2000,
  editable = true,
  collaborationEnabled = false,
  collaborationRuntime = null,
  onCollaborationSyncChange,
  compact = false,
  edgeToEdge = false,
  noteWindowDepth = 0,
  noteWindowAncestorTargetIds,
  className = "",
}: MarkdownEditorProps) {
  const openMenu = useContextMenuStore((s) => s.openMenu);
  const pathname = usePathname();
  // Only the single-content overlay embed lacks the context-menu portal; the
  // side panel mounts it in its own shell, so it gets the app's real menu.
  const isEmbedMode = pathname?.startsWith("/embed/content") ?? false;

  // Pre-load template/snippet data so right-click context menu has categories ready
  useEffect(() => {
    useTemplateStore.getState().fetchCategories();
    useTemplateStore.getState().fetchTemplates();
    useSnippetStore.getState().fetchCategories();
    useSnippetStore.getState().fetchSnippets();
  }, []);  
  const [, setIsSaving] = useState(false);
  const [, setHasUnsavedChanges] = useState(false);
  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false);
  // In-document AI image gen dialog — opens via the /ai-image slash
  // command. On creation, fires the existing `insert-ai-image` event
  // which the editor already handles for chat-tool-generated images.
  const [aiImageDialogOpen, setAiImageDialogOpen] = useState(false);
  const [remoteCollaborators, setRemoteCollaborators] = useState<RemoteCollaborator[]>([]);
  const [cursorLabels, setCursorLabels] = useState<CollaborationCursorLabel[]>([]);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  /**
   * The save the pending timeout WOULD run, held separately so it can be
   * flushed — run immediately — when the editor unmounts, the pane
   * navigates, or the page goes away. Null whenever no save is pending.
   */
  const pendingSaveRef = useRef<
    ((opts?: { flush?: boolean; keepalive?: boolean }) => Promise<void>) | null
  >(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const appliedEditableRef = useRef<boolean | null>(null);
  // Track the last content we saved so we can distinguish save-echoes
  // (parent updating state after our save) from genuine external updates
  // (navigation, refetch). Prevents cursor-jump-on-autosave bug.
  const lastSavedContentRef = useRef<JSONContent | null>(null);
  // Snapshot the onSave callback in a ref so the timeout always uses the
  // version that was current when the edit happened — not a stale or
  // re-created callback that might target a different document.
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  // Track which contentId this editor instance is bound to, so we can
  // discard saves that fire after the user navigated away.
  const contentIdRef = useRef(contentId);
  contentIdRef.current = contentId;
  // Track the timestamp of the last user-initiated input gesture (keystroke,
  // paste, drop, non-remote ProseMirror transaction). Auto-saves within
  // USER_INPUT_RECENCY_MS of the last gesture get tagged `userInitiated:true`
  // on the PATCH body, which lets the server's shrink-refusal guard bypass.
  // The bug class this addresses: editor mounts + 2-second auto-save fires
  // with empty/template content + no user gesture ever happened on this
  // instance → the ref is null → save goes out without the flag → server
  // refuses the destructive overwrite. See app/api/content/content/[id]/route.ts.
  const lastUserInputAtRef = useRef<number | null>(null);
  const USER_INPUT_RECENCY_MS = 10_000;
  // Sprint 37: File input for image upload via slash command
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Ref for insertImageFromFile — editorProps closures are frozen at first render
  // (useEditor doesn't re-apply editorProps on re-renders), so they'd capture a
  // stale version where editor=null. Same pattern as onSaveRef/contentIdRef.
  const insertImageFromFileRef = useRef<(file: File) => void>(() => {});
  // Same frozen-closure reason: ⇧⌘V with an image pastes its OCR'd text.
  const pasteImagesAsTextRef = useRef<(files: File[], engine?: "local" | "ai") => void>(() => {});
  const shouldUseCollaboration =
    collaborationEnabled && Boolean(contentId) && Boolean(collaborationRuntime);
  const runtimeYdoc = collaborationRuntime?.ydoc ?? null;
  const runtimeProvider = collaborationRuntime?.provider ?? null;
  const runtimeUser = collaborationRuntime?.user ?? null;
  const runtimePersistenceState = collaborationRuntime?.state.persistenceState ?? null;
  const runtimeBootstrapState = collaborationRuntime?.state.bootstrapState ?? null;
  const runtimeReadOnly = collaborationRuntime?.state.readOnly ?? false;
  const runtimeEditPolicy = collaborationRuntime?.state.editPolicy ?? null;
  const runtimeConnectionState = collaborationRuntime?.state.connectionState ?? null;
  const runtimeNetworkState = collaborationRuntime?.state.networkState ?? null;
  // Set for a few seconds when the document recovers from offline (runtime's markSynced).
  const runtimeRecoveredAt = collaborationRuntime?.state.recoveredAt ?? null;
  // Set for a few seconds when a sync merged this tab's own edits with a change
  // the server document received while the tab was detached (runtime's markSynced).
  const runtimeRemoteWriteMergedAt = collaborationRuntime?.state.remoteWriteMergedAt ?? null;
  const runtimeLocalDirty = collaborationRuntime?.state.localDirty ?? false;
  const runtimeUnsyncedUpdateCount = collaborationRuntime?.state.unsyncedUpdateCount ?? 0;
  const viewerExtensions = useMemo(() => getViewerExtensions(), []);
  const safeContent = useMemo(
    () => sanitizeTipTapJsonWithExtensions(content, viewerExtensions).json,
    [content, viewerExtensions]
  );
  // Does the durable REST payload prove this note has real content? This is the
  // authoritative "content exists" signal — the NotePayload is persisted and
  // survives regardless of collaboration state. When it is true we must NEVER
  // show a blank document: the collaboration Y.Doc has to actually carry that
  // content before the editor is allowed to bind to it.
  const restContentIsMeaningful = useMemo(
    () => hasMeaningfulTipTapContent(safeContent),
    [safeContent]
  );
  // Reactively track whether the collaboration Y.Doc's "default" field carries
  // meaningful content yet. The Y.Doc mutates in place (bootstrap seeding,
  // canonical apply, provider sync), so we observe it rather than reading once.
  // We stop observing as soon as it reports ready — subsequent user typing does
  // not need this (potentially heavy) fromYdoc transform on every keystroke.
  const [ydocContentReady, setYdocContentReady] = useState(false);
  useEffect(() => {
    if (!runtimeYdoc) {
      setYdocContentReady(false);
      return;
    }
    // Reset for this (possibly new) document, then read the current state.
    if (ydocHasMeaningfulDefaultContent(runtimeYdoc)) {
      setYdocContentReady(true);
      return;
    }
    setYdocContentReady(false);
    const fragment = runtimeYdoc.getXmlFragment("default");
    // This observer removes ITSELF once content arrives, so the cleanup below
    // must not remove it a second time — yjs logs "Tried to remove event
    // handler that doesn't exist" for the duplicate. One flag, one removal,
    // whichever path gets there first.
    let observing = false;
    const stopObserving = () => {
      if (!observing) return;
      observing = false;
      fragment.unobserveDeep(evaluate);
    };
    const evaluate = () => {
      if (ydocHasMeaningfulDefaultContent(runtimeYdoc)) {
        setYdocContentReady(true);
        // Once content is present it stays present for binding purposes; stop
        // paying for the (full fromYdoc) transform on every structural
        // mutation.
        stopObserving();
      }
    };
    fragment.observeDeep(evaluate);
    observing = true;
    return stopObserving;
  }, [runtimeYdoc]);
  // Anti-blank-document guard (the whole point of this component's care around
  // collaboration): the editor may bind to the collaborative Y.Doc only when
  // either the note is genuinely empty (nothing to protect) or the Y.Doc has
  // actually materialized the content the REST payload promises. Otherwise the
  // "plain" branch keeps the REST content on screen — a document that exists
  // never renders blank. The gate is sticky: once we have entered collaboration
  // for this instance we never fall back out of it (a later transient empty
  // read must not unbind a live collaborative session).
  const hasEnteredCollaborationRef = useRef(false);
  const collaborationBindingSafe =
    hasEnteredCollaborationRef.current || !restContentIsMeaningful || ydocContentReady;
  // Tracks the content reference the editor currently holds, seeded with the
  // value the editor is created with (see useEditor `content` below). The
  // content-sync effect compares against this to skip the redundant initial
  // setContent — the editor already mounts with safeContent, so re-applying it
  // on first render is a wasted doc re-parse on the critical (LCP) path.
  const appliedContentRef = useRef<JSONContent | null>(safeContent);
  const isPlainEditorFallback =
    shouldUseCollaboration && runtimeEditPolicy?.reason === "degraded-plain-fallback";
  const collaborationState = useMemo(
    () =>
      shouldUseCollaboration &&
      !isPlainEditorFallback &&
      runtimeYdoc &&
      runtimePersistenceState === "localReady" &&
      runtimeBootstrapState === "ready" &&
      collaborationBindingSafe
        ? {
            document: runtimeYdoc,
            provider: runtimeProvider,
            readOnly: runtimeEditPolicy ? !runtimeEditPolicy.editable : runtimeReadOnly,
            user: runtimeUser ?? {
              name: "Collaborator",
              color: "#c4a15a",
            },
          }
        : null,
    [
      shouldUseCollaboration,
      isPlainEditorFallback,
      runtimeProvider,
      runtimeEditPolicy,
      runtimeBootstrapState,
      runtimePersistenceState,
      runtimeReadOnly,
      runtimeUser,
      runtimeYdoc,
      collaborationBindingSafe,
    ]
  );
  // Latch the sticky guard the moment we successfully enter collaboration, so a
  // later transient "Y.Doc looks empty" read can never tear down a live session.
  useEffect(() => {
    if (collaborationState) hasEnteredCollaborationRef.current = true;
  }, [collaborationState]);
  // This editor instance is reused across documents (see contentIdRef), so the
  // sticky collaboration latch must be released on navigation — otherwise a new
  // note would inherit the previous note's "already bound" state and skip the
  // anti-blank guard.
  useEffect(() => {
    hasEnteredCollaborationRef.current = false;
  }, [contentId]);
  const collaborationWarning = collaborationRuntime?.state.warning ?? null;
  const collaborationNotice = runtimeEditPolicy?.warning ?? collaborationWarning;
  const isCollaborationEditBlocked =
    shouldUseCollaboration && runtimeEditPolicy ? !runtimeEditPolicy.editable : false;
  const isCollaborationBooting =
    shouldUseCollaboration && runtimeEditPolicy?.reason === "booting-local-state";
  const collaborationBootMessage =
    runtimeEditPolicy?.warning ?? "Loading local collaborative state before editing is enabled.";
  const isCollaborationConnecting =
    runtimeNetworkState !== "offline" &&
    runtimeEditPolicy?.reason !== "offline-local-durable" &&
    (runtimeConnectionState === "promoting" || runtimeConnectionState === "connecting");
  const effectiveEditable =
    editable &&
    (!shouldUseCollaboration || Boolean(runtimeEditPolicy?.editable));
  const editorMode = collaborationState
    ? collaborationState.provider
      ? "collaboration"
      : "collaboration-local"
    : isPlainEditorFallback
      ? "plain-fallback"
      : "plain";
  // The document this editor instance must be bound to; a useEditor dep (see
  // the deps comment there). Identity, not contents — one ydoc per note.
  const collaborationDocument = collaborationState?.document ?? null;
  const shouldSkipRestAutosaveForCollaboration =
    shouldUseCollaboration &&
    (runtimeNetworkState === "offline" ||
      runtimeConnectionState === "disconnectedButDirty" ||
      runtimeEditPolicy?.reason === "offline-local-durable" ||
      runtimeEditPolicy?.reason === "degraded-local-fallback");
  // Read via ref inside the editor's onUpdate. This flag flips on TRANSIENT
  // connection states (the very first keystroke while disconnected flips
  // disconnectedButDirty) — keeping it in the useEditor deps recreated the
  // whole editor mid-keystroke, stealing the caret on every edit whenever
  // collaboration couldn't connect (2026-07-20 incident).
  const shouldSkipRestAutosaveRef = useRef(shouldSkipRestAutosaveForCollaboration);
  useEffect(() => {
    shouldSkipRestAutosaveRef.current = shouldSkipRestAutosaveForCollaboration;
  }, [shouldSkipRestAutosaveForCollaboration]);

  useEffect(() => {
    if (!collaborationState) {
      setRemoteCollaborators((current) => (current.length === 0 ? current : []));
      setCursorLabels((current) => (current.length === 0 ? current : []));
      return;
    }

    const syncRemoteCollaborators = () => {
      const nextCollaborators = remoteCollaboratorsFromProvider(
        collaborationState.provider,
        collaborationState.document
      );
      setRemoteCollaborators((current) =>
        collaboratorsKey(current) === collaboratorsKey(nextCollaborators)
          ? current
          : nextCollaborators
      );
    };

    syncRemoteCollaborators();
    const presenceInterval = setInterval(syncRemoteCollaborators, 1000);
    return () => {
      clearInterval(presenceInterval);
      setRemoteCollaborators((current) => (current.length === 0 ? current : []));
      setCursorLabels((current) => (current.length === 0 ? current : []));
    };
  }, [collaborationState]);

  useEffect(() => {
    if (!collaborationRuntime || !onCollaborationSyncChange) return;
    const isSaving =
      runtimeConnectionState === "promoting" ||
      runtimeConnectionState === "connecting" ||
      runtimeUnsyncedUpdateCount > 0;
    const hasUnsavedChanges =
      runtimeLocalDirty ||
      runtimeUnsyncedUpdateCount > 0 ||
      runtimeConnectionState === "disconnectedButDirty";

    onCollaborationSyncChange({
      isSaving,
      hasUnsavedChanges,
      ...(!hasUnsavedChanges && runtimeConnectionState === "synced"
        ? { lastSaved: new Date() }
        : {}),
    });
  }, [
    collaborationRuntime,
    runtimeConnectionState,
    runtimeLocalDirty,
    runtimeUnsyncedUpdateCount,
    onCollaborationSyncChange,
  ]);

  // Initialize editor
  const editor = useEditor({
    extensions: getEditorExtensions({
      collaboration: collaborationState
        ? {
            document: collaborationState.document,
            provider: collaborationState.provider,
            field: "default",
            user: {
              name: collaborationState.user.name,
              color: collaborationState.user.color,
            },
          }
        : undefined,
      onWikiLinkClick,
      fetchNotesForWikiLink,
      promoteRowForWikiLink,
      onTagClick,
      fetchTags,
      createTag,
      onTagSelect,
      fetchPeopleMentions,
      onPersonMentionClick,
      noteWindowDepth,
      noteWindowAncestorTargetIds,
      // Ref-read, not a snapshot: this editor instance can be re-bound to
      // a different document (contentId prop changes without recreation),
      // and the Note Window self-embed guard must always see the current one.
      getHostContentId: () => contentIdRef.current ?? undefined,
    }),
    content: collaborationState ? undefined : safeContent,
    editable: effectiveEditable,
    immediatelyRender: false, // Prevent SSR hydration mismatch
    editorProps: {
      attributes: {
        class: [
          edgeToEdge
            ? "prose prose-sm max-w-none focus:outline-none min-h-[120px] px-2 pt-1 pb-1 dg-editor-edge-to-edge"
            : compact
            ? "prose prose-sm max-w-none focus:outline-none min-h-[120px] px-4 pt-2 pb-2"
            : "prose prose-sm sm:prose lg:prose-lg xl:prose-xl max-w-none focus:outline-none min-h-[500px] px-6 pt-3 pb-4",
          effectiveEditable ? "block-editing-active" : "",
        ].join(" ").trim(),
      },
      // Sprint 37: Allow external file drops (Finder, desktop, etc.)
      // Both dragenter AND dragover must call preventDefault for the browser
      // to accept the drop (WebKit/Safari requires both).
      handleDOMEvents: {
        dragenter: (_view, event) => {
          if (event.dataTransfer?.types.includes("Files")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
          return false;
        },
        dragover: (_view, event) => {
          if (event.dataTransfer?.types.includes("Files")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
          return false;
        },
        // Content dragged out of another note's editor is the wrapper's
        // onDrop's to place (it also removes it from the source); claimed
        // here so ProseMirror's built-in drop doesn't insert it a second time.
        drop: (view) => isForeignEditorDropOn(view),
      },
      // ⇧⌘V with only an image on the clipboard: Chromium fires NO paste event
      // ("paste and match style" is text-only), so watch the chord itself and
      // read the clipboard when no paste follows. See paste-modifier.ts.
      handleKeyDown: (view, event) => {
        // ⌥⌘V / Ctrl+Alt+V: the user's AI model reads the clipboard image.
        if (isAiPasteChord(event)) {
          event.preventDefault();
          handleAiPasteChord((image) => {
            const file = new File([image], "pasted-image.png", { type: image.type });
            pasteImagesAsTextRef.current([file], "ai");
          });
          return true;
        }
        if (isPasteAsTextChord(event)) {
          handlePasteAsTextChord({
            onImage: (image) => {
              const file = new File([image], "pasted-image.png", { type: image.type });
              pasteImagesAsTextRef.current([file]);
            },
            // ProseMirror's own plain-text paste pipeline (paste handlers run).
            onText: (text) => view.pasteText(text),
          });
        }
        return false;
      },
      // Sprint 37: Image paste handler
      // Uses insertImageFromFileRef to avoid stale closure (see ref declaration)
      handlePaste: (view, event) => {
        // Tells the ⇧⌘V chord watcher the browser delivered a real paste.
        notePasteEvent(event);
        const files = Array.from(event.clipboardData?.files || []);
        const imageFiles = files.filter((f) => f.type.startsWith("image/"));

        if (imageFiles.length > 0) {
          event.preventDefault();
          // ⇧⌘V is "paste as text"; an image's text is its OCR. The image
          // itself is never uploaded on this path.
          if (isPasteAsText()) {
            pasteImagesAsTextRef.current(imageFiles);
            return true;
          }
          for (const file of imageFiles) {
            insertImageFromFileRef.current(file);
          }
          return true;
        }

        // Inside a code block, EVERYTHING pasted is code. ProseMirror's own
        // paste path already does the right thing there (one text node, every
        // line kept), but this handler runs first — and the image-URL and
        // markdown branches below used to hijack it: "Always format" replaced
        // the literal paste with block nodes a code block cannot hold (nothing
        // or one line landed), and the toast's "convert" undid the good paste.
        // Bail before either branch so the default literal paste proceeds.
        if (view.state.selection.$from.parent.type.spec.code) {
          return false;
        }

        // Check for image URL paste
        const text = event.clipboardData?.getData("text/plain");
        if (text && isImageUrl(text)) {
          event.preventDefault();
          const { state, dispatch } = view;
          const node = state.schema.nodes.image.create({
            src: text,
            source: "url",
          });
          const tr = state.tr.replaceSelectionWith(node);
          dispatch(tr);
          return true;
        }

        // Markdown-paste handling. We never silently auto-convert by DEFAULT (a
        // code snippet or literal "#" must stay literal). Instead:
        //   • opted into "Always format" → convert immediately here, via the
        //     paste event (no clipboard permission needed);
        //   • otherwise warn with an explicit 3-choice toast, unless silenced.
        //
        // Neither applies to a paste that came FROM a ProseMirror editor: that
        // content arrives as a rich slice, so nothing was flattened to warn
        // about, and "Always format" would actively downgrade it by re-parsing
        // the plain-text flavour instead. See isProseMirrorClipboardHtml().
        const pastedAsRichSlice = isProseMirrorClipboardHtml(
          event.clipboardData?.getData("text/html"),
        );

        if (text && !pastedAsRichSlice && isLikelyMarkdown(text)) {
          const pasted = text;

          if (isMarkdownPasteAutoFormat()) {
            // One action: skip the literal paste, insert formatted content.
            event.preventDefault();
            const ed = useEditorInstanceStore.getState().getEditor(contentIdRef.current);
            const parsed = markdownPasteToTiptap(pasted).content ?? [];
            if (ed && parsed.length > 0) {
              ed.chain().focus().insertContent(parsed).run();
              return true;
            }
            // Unparseable — fall through to a normal literal paste.
            return false;
          }

          if (!isMarkdownPasteHintDismissed()) {
            // The literal paste still proceeds (return false below). The toast
            // offers to replace it: "convert" undoes the literal paste, then
            // inserts parsed — TWO separate dispatches, since chaining undo()
            // with insertContent() drops the insert (the vanish bug).
            const convertThisPaste = () => {
              const ed = useEditorInstanceStore.getState().getEditor(contentIdRef.current);
              if (!ed) return;
              const parsed = markdownPasteToTiptap(pasted).content ?? [];
              if (parsed.length === 0) return; // unparseable — keep the literal
              ed.commands.undo();
              ed.chain().focus().insertContent(parsed).run();
            };
            toast.custom(
              (id) => (
                <MarkdownPasteToast
                  onConvert={() => {
                    convertThisPaste();
                    toast.dismiss(id);
                  }}
                  onAlways={() => {
                    setMarkdownPasteAutoFormat(true);
                    convertThisPaste();
                    toast.dismiss(id);
                  }}
                  onClose={() => toast.dismiss(id)}
                  onDismiss={() => {
                    dismissMarkdownPasteHint();
                    toast.dismiss(id);
                  }}
                />
              ),
              { duration: 10000 },
            );
          }
        }

        return false;
      },
      // Sprint 37: Image drop handler (ProseMirror-level)
      // Uses insertImageFromFileRef to avoid stale closure (see ref declaration)
      handleDrop: (_view, event, slice, moved) => {
        if (moved) return false; // Internal node drags handled in React onDrop

        const files = Array.from(event.dataTransfer?.files || []);
        const imageFiles = files.filter((f) => f.type.startsWith("image/"));

        if (imageFiles.length > 0) {
          event.preventDefault();
          for (const file of imageFiles) {
            insertImageFromFileRef.current(file);
          }
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      const json = editor.getJSON();

      // Trigger immediate onChange
      onChange?.(json);

      // Update stats from CharacterCount extension
      if (onStatsChange) {
        const storage = editor.storage.characterCount;
        onStatsChange({
          words: storage?.words?.() || 0,
          characters: storage?.characters?.() || 0,
          charactersWithoutSpaces: 0, // Not easily available from extension
        });
      }

      // Extract outline from headings (debounced via onOutlineChange caller)
      if (onOutlineChange) {
        const outline = extractOutline(json);
        onOutlineChange(outline);
      }

      // ── User-intent recency tracking ─────────────────────────────────────
      // Only docChanged transactions count (cursor moves alone don't), and
      // only transactions that did NOT originate from Yjs collab sync. The
      // y-prosemirror integration tags incoming sync transactions with a
      // `ySyncPluginKey`-derived meta key; checking for any falsy custom
      // origin is a more portable signal. We additionally exclude
      // transactions tagged with a literal `remote` meta key (used in some
      // code paths). The result: a real user keystroke / paste / drop /
      // delete updates the ref, while remote sync arrivals and programmatic
      // setContent calls (which set their own meta) do not.
      const isUserOrigin =
        transaction.docChanged &&
        !transaction.getMeta("y-sync$") &&
        !transaction.getMeta("remote") &&
        !transaction.getMeta("addToHistory") /* y-prosemirror history merges */ &&
        transaction.getMeta("paste") !== false; /* paste is allowed */
      if (isUserOrigin) {
        lastUserInputAtRef.current = Date.now();
      }
      // ─────────────────────────────────────────────────────────────────────

      // Hard gate: REST autosave persists user intent. Non-user transactions
      // (programmatic setContent, collab y-sync arrival, extension mutations,
      // undo/redo replays) trigger onUpdate but represent no unsaved work —
      // the doc is either still in its persisted state, or its real
      // persistence path is the Y.Doc on Hocuspocus.
      //
      // Discovered via [editor:autosave:scheduled] diagnostic (PR #43): every
      // tab switch on a collab-active doc fired a y-sync$ transaction that
      // scheduled an unnecessary PATCH ~1s of pure server work. The earlier
      // gate (`collaborationState?.provider`) sat in stale closure state and
      // missed the case where collab connects after onUpdate's closure was
      // captured. Checking is_user_origin directly is the stronger condition.
      if (!isUserOrigin) {
        clientLogger.debug({
          layer: "editor",
          event: "autosave:skipped_non_user_origin",
          summary: "autosave dropped — transaction not user-driven",
          attrs: {
            content_id: contentIdRef.current ?? "unknown",
            doc_changed: transaction.docChanged,
            steps_count: transaction.steps.length,
          },
        });
        return;
      }

      // Mark as unsaved
      setHasUnsavedChanges(true);

      // Clear existing timeout. A newer edit supersedes the pending save — and
      // if one of the early returns below fires, there must be NO pending save
      // left behind for a flush to pick up.
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      pendingSaveRef.current = null;

      if (collaborationState?.provider || shouldSkipRestAutosaveRef.current) {
        return;
      }

      // Schedule auto-save.
      // IMPORTANT: Snapshot the save callback AND contentId at the moment the
      // edit happens. This prevents the race condition where the user navigates
      // to a different document during the debounce window — without this,
      // React could give us a fresh handleSave targeting the NEW document,
      // causing Doc A's content to overwrite Doc B.
      const snapshotSave = onSaveRef.current;
      const snapshotContentId = contentIdRef.current;
      // Bound to a collaborative copy with no live connection (a note open by
      // one person): the REST save is the only way these edits reach the
      // server, so it carries this Y.Doc too and the stored copy keeps up.
      // Otherwise the payload drifted ahead, the server caught up with its
      // OWN items, and this editor's items for the same text met them when a
      // collaborator arrived — the note doubled (collaboration/lineage.ts).
      const snapshotYdoc = collaborationState?.document ?? null;
      if (snapshotSave) {
        // Diagnosis: record what kind of transaction is scheduling this
        // autosave. Phase A of the autosave-on-tab-switch investigation —
        // we want to confirm whether tab activation is triggering saves
        // via programmatic setContent (the prime suspect), extension
        // mutation, collab sync, or genuine user input. Step kinds and
        // meta keys identify each class without requiring source diving
        // in DevTools.
        const stepKinds = transaction.steps
          .slice(0, 4)
          .map((s) => s.constructor?.name ?? "Unknown")
          .join(",");
        // ProseMirror Transaction.meta is a private field but the only
        // way to enumerate which keys were tagged on this tx without
        // calling getMeta(key) for every possible key.
        const txWithMeta = transaction as unknown as { meta?: Record<string, unknown> };
        const metaKeys =
          txWithMeta.meta && typeof txWithMeta.meta === "object"
            ? Object.keys(txWithMeta.meta).slice(0, 6).join(",")
            : "";
        clientLogger.info({
          layer: "editor",
          event: "autosave:scheduled",
          summary: `autosave queued (${isUserOrigin ? "user" : "programmatic"})`,
          attrs: {
            content_id: snapshotContentId ?? "unknown",
            is_user_origin: isUserOrigin,
            doc_changed: transaction.docChanged,
            steps_count: transaction.steps.length,
            step_kinds: stepKinds || "none",
            meta_keys: metaKeys || "none",
            delay_ms: autoSaveDelay,
          },
        });
        const runSave = async (opts: { flush?: boolean; keepalive?: boolean } = {}) => {
          // Guard: if contentId changed since the edit, discard this save.
          // NOT on a flush — a flush is by definition firing after navigation,
          // and the snapshot binds it to the document the edit came from.
          if (!opts.flush && snapshotContentId && contentIdRef.current !== snapshotContentId) {
            clientLogger.info({
              layer: "editor",
              event: "autosave:skipped_navigated",
              summary: "autosave dropped — pane navigated during debounce",
              attrs: { content_id: snapshotContentId },
            });
            return;
          }
          setIsSaving(true);
          try {
            // Track the content object we're about to save. When the parent
            // calls setNoteContent(content) after save, it echoes back as a
            // prop change. The ref lets us skip the setContent call for that echo.
            lastSavedContentRef.current = json;
            // Compute user-intent metadata for this specific save based on
            // the most recent recorded gesture vs the save fire time. If
            // the ref is null (no user input on this editor instance), the
            // save goes out WITHOUT userInitiated — server shrink guard
            // applies normally.
            const lastInputAt = lastUserInputAtRef.current;
            const secondsSinceInput =
              lastInputAt !== null
                ? Math.round(((Date.now() - lastInputAt) / 1000) * 100) / 100
                : null;
            const userInitiated =
              lastInputAt !== null && Date.now() - lastInputAt < USER_INPUT_RECENCY_MS;
            clientLogger.info({
              layer: "editor",
              event: "autosave:executed",
              summary: `autosave PATCH firing (${userInitiated ? "user-initiated" : "programmatic"})`,
              attrs: {
                content_id: snapshotContentId ?? "unknown",
                user_initiated: userInitiated,
                seconds_since_input:
                  secondsSinceInput !== null ? secondsSinceInput : -1,
              },
            });
            await snapshotSave(json, {
              userInitiated,
              secondsSinceInput: secondsSinceInput ?? undefined,
              ...(opts.flush ? { flush: true } : {}),
              ...(opts.keepalive ? { keepalive: true } : {}),
              // Encoded at fire time, so it holds every edit up to this save.
              ...(snapshotYdoc ? { collaborationUpdate: Y.encodeStateAsUpdate(snapshotYdoc) } : {}),
            });
            setHasUnsavedChanges(false);
          } catch (error) {
            clientLogger.error({
              layer: "editor",
              event: "markdown_autosave:caught",
              summary: "tiptap autosave failed",
              attrs: { content_id: contentId ?? "unknown" },
              error,
            });
            lastSavedContentRef.current = null;
            // Keep hasUnsavedChanges=true on error
          } finally {
            setIsSaving(false);
          }
        };
        pendingSaveRef.current = runSave;
        saveTimeoutRef.current = setTimeout(() => {
          pendingSaveRef.current = null;
          saveTimeoutRef.current = null;
          void runSave();
        }, autoSaveDelay);
      }
    },
    // Recreate the editor when the collaboration provider's presence changes
    // (editorMode encodes it) — that transition genuinely requires a new
    // editor instance — and when the Y.Doc it is bound to changes identity.
    //
    // The second one is load-bearing. The Collaboration extension takes the
    // document at creation; nothing re-points it. This instance is reused
    // across documents (contentIdRef), and a switch between two notes whose
    // runtimes are BOTH warm — the other pane has the note open, or it was
    // viewed in the last five minutes — hands over the new ydoc with
    // editorMode unchanged ("collaboration" → "collaboration"). Without this
    // dep the editor kept showing, and WRITING TO, the previous note's Y.Doc
    // under the new note's title (owner report 2026-10-06: dragging tabs
    // between panes put one note's body under another's name — an edit there
    // would have gone into the wrong note). A cold runtime never hit it: the
    // handle is null for a render, editorMode dips to "plain", and the
    // recreate happened by accident.
    //
    // Everything else is handled without recreation: editability via the
    // setEditable effect below, autosave skipping via
    // shouldSkipRestAutosaveRef. Recreating on those transient flags is what
    // turned every connection blip into a stolen caret — and a reconnect does
    // NOT change the ydoc (Path A: one ydoc per note for the runtime's life),
    // so this dep stays quiet through blips.
  }, [editorMode, collaborationDocument]);

  useEffect(() => {
    if (!editor) return;
    if (
      appliedEditableRef.current === effectiveEditable &&
      editor.isEditable === effectiveEditable
    ) {
      return;
    }
    appliedEditableRef.current = effectiveEditable;
    if (editor.isEditable !== effectiveEditable) {
      editor.setEditable(effectiveEditable);
    }
  }, [editor, effectiveEditable]);

  // Expose the note's Y.Doc on editor.storage so embedded block node-views
  // (e.g. excalidrawBlock) can attach to sub-maps without acquiring a second
  // collaboration runtime. Path A: one note = one ydoc = one WebSocket.
  // TipTap's Storage type is per-extension; we stash this under an ad-hoc key,
  // which is why the cast is necessary.
  useEffect(() => {
    if (!editor) return;
    const storage = editor.storage as unknown as Record<string, unknown>;
    storage.noteYdoc = runtimeYdoc;
    return () => {
      if (storage.noteYdoc === runtimeYdoc) {
        storage.noteYdoc = null;
      }
    };
  }, [editor, runtimeYdoc]);

  const refreshCursorLabels = useCallback(() => {
    const container = editorScrollRef.current;
    if (!container || remoteCollaborators.length === 0) {
      setCursorLabels((current) => (current.length === 0 ? current : []));
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const nextLabels = remoteCollaborators.flatMap((collaborator) => {
      const caret = container.querySelector<HTMLElement>(
        `[data-collaboration-client-id="${collaborator.clientId}"]`
      );
      if (!caret) return [];

      const caretRect = caret.getBoundingClientRect();
      return [
        {
          ...collaborator,
          left: caretRect.left - containerRect.left + container.scrollLeft,
          top: caretRect.top - containerRect.top + container.scrollTop,
        },
      ];
    });

    setCursorLabels((current) =>
      cursorLabelsKey(current) === cursorLabelsKey(nextLabels) ? current : nextLabels
    );
  }, [remoteCollaborators]);

  useEffect(() => {
    if (!collaborationState || !editor) {
      setCursorLabels([]);
      return;
    }

    const container = editorScrollRef.current;
    if (!container) return;

    let frame: number | null = null;
    const scheduleRefresh = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
      frame = window.requestAnimationFrame(() => {
        frame = null;
        refreshCursorLabels();
      });
    };

    scheduleRefresh();
    const prosemirror = container.querySelector(".ProseMirror");
    const observer = new MutationObserver(scheduleRefresh);
    if (prosemirror) {
      observer.observe(prosemirror, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    }

    container.addEventListener("scroll", scheduleRefresh, { passive: true });
    window.addEventListener("resize", scheduleRefresh);
    const interval = window.setInterval(scheduleRefresh, 500);

    return () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
      observer.disconnect();
      container.removeEventListener("scroll", scheduleRefresh);
      window.removeEventListener("resize", scheduleRefresh);
      window.clearInterval(interval);
    };
  }, [collaborationState, editor, refreshCursorLabels]);

  // Sync editor content when the prop changes from an EXTERNAL source
  // (navigation to a different note, refetch after rename).
  // Skip when the change is a save-echo: the parent updating state after
  // our own autosave — applying that would reset the cursor and lose
  // any content the user typed during the save round-trip.
  useEffect(() => {
    if (!editor || !safeContent) return;
    if (collaborationState) return;

    // Already applied (including the initial mount, where the editor was
    // created with this exact content) — skip the redundant re-parse.
    if (safeContent === appliedContentRef.current) return;

    // If this content matches what we just saved, it's a save-echo — skip it
    if (safeContent === lastSavedContentRef.current) {
      lastSavedContentRef.current = null;
      appliedContentRef.current = safeContent;
      return;
    }

    // Genuine external update — apply it
    editor.commands.setContent(safeContent);
    appliedContentRef.current = safeContent;
  }, [collaborationState, editor, safeContent]);

  // Viewport memory — "leave a tab, come back to the same spot".
  //
  // Disabled in `compact` mode: that is the attached-notes drawer, where
  // `ExpandableEditor` wraps us in its own `overflow-y-auto` and owns the
  // "note" region for that content. Both claiming it would have two elements
  // writing one key.
  //
  // Keyed on the outer wrapper rather than `editorScrollRef` so the hook's
  // scroller lookup stays in one place, and so `editorScrollRef` keeps its
  // single existing job (positioning remote collaborator cursor labels).
  //
  // `restoreKey: editor`: the editor is recreated IN PLACE for the same note
  // when the collaboration provider sleeps or wakes (`editorMode` dep). The
  // DOM rebuild collapses the scroller to 0, so the remembered offset has to
  // be restored on that rebuild too, not only on a new `contentId` (#319).
  //
  // `ready`: this editor instance is reused ACROSS notes and only rebuilt when
  // the bound Y.Doc changes (useEditor deps), so right after a switch it still
  // shows the PREVIOUS note's text. It holds this note once the document it is
  // bound to IS this note's document (null === null for a plain note, whose
  // text the content-sync effect above has already applied). Restoring or
  // recording before that applied one note's offset to another note's text.
  const viewportRef = useViewportMemory(contentId, "note", {
    enabled: !compact,
    restoreKey: editor,
    ready:
      Boolean(editor) &&
      (editor ? boundCollaborationDocument(editor) : null) === collaborationDocument,
  });

  // Caret half of #319: keep selection + focus through the same in-place
  // recreation. Snapshot on the old instance's `destroy` (emitted before its
  // view unmounts, so selection and focus are still readable); restore into
  // the next instance only if it is bound to the same Y.Doc
  // (lib/domain/editor/recreation-caret.ts has the identity rule). Restore
  // waits for the Y.Doc content to render (y-prosemirror replaces the
  // document a tick after creation) so the selection isn't wiped by that
  // first render.
  const recreationCaretRef = useRef<RecreationCaret | null>(null);
  useEffect(() => {
    if (!editor) return;
    const ydoc = boundCollaborationDocument(editor);

    // Read, not consumed: StrictMode's mount → cleanup → mount would otherwise
    // spend the snapshot on the run whose restore the cleanup cancels. It can't
    // go stale — every recreation is preceded by a `destroy` that overwrites it
    // (with null when the editor wasn't focused).
    const restore = resolveRecreationCaret(recreationCaretRef.current, ydoc);

    let raf = 0;
    if (restore) {
      let frame = 0;
      const attempt = () => {
        if (editor.isDestroyed) return;
        const contentArrived = editor.state.doc.content.size >= restore.to;
        if (!contentArrived && frame < MAX_CARET_RESTORE_FRAMES) {
          frame += 1;
          raf = requestAnimationFrame(attempt);
          return;
        }
        // The reader already clicked back in: their new caret wins.
        if (editor.isFocused) return;
        // setTextSelection clamps to the document; no scrollIntoView, and
        // view.focus() focuses with preventScroll, so this never fights the
        // viewport restore.
        editor.commands.setTextSelection(restore);
        editor.view.focus();
      };
      raf = requestAnimationFrame(attempt);
    }

    const capture = () => {
      recreationCaretRef.current = captureRecreationCaret(
        ydoc,
        editor.state.selection,
        editor.isFocused
      );
    };
    editor.on("destroy", capture);

    return () => {
      cancelAnimationFrame(raf);
      editor.off("destroy", capture);
    };
  }, [editor]);

  // Initial stats update when editor is created
  useEffect(() => {
    if (editor && onStatsChange) {
      const storage = editor.storage.characterCount;
      onStatsChange({
        words: storage?.words?.() || 0,
        characters: storage?.characters?.() || 0,
        charactersWithoutSpaces: 0, // Not easily available from extension
      });
    }
  }, [editor, onStatsChange]);

  // Register editor instance in global store for AI chat panel access
  useEffect(() => {
    if (editor && contentId) {
      useEditorInstanceStore.getState().setEditor(contentId, editor);
    }
    return () => {
      if (contentId) {
        useEditorInstanceStore.getState().clearEditor(contentId);
      }
    };
  }, [contentId, editor]);

  // Images and audio entering or leaving this note's text show in the file
  // tree at once, not after the save (lib/features/content/in-text-media.ts).
  useInTextMediaTracker(editor, contentId);
  // Content dragged out of this note while its editor wasn't mounted (a tab
  // opened by hovering it replaced the pane's editor) leaves it once it's back.
  // Only once the editor is bound to the note's collaborative document
  // (live or offline): a first paint from cache is replaced, so a removal
  // made there would be lost. A plain editor is ready at once.
  usePendingDragRemovals(
    editor,
    contentId,
    !shouldUseCollaboration ||
      editorMode === "collaboration" ||
      editorMode === "collaboration-local",
  );

  // Handle Cmd+K / Ctrl+K keyboard shortcut for link dialog
  useEffect(() => {
    if (!editor) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      // Check for Cmd+K (Mac) or Ctrl+K (Windows/Linux)
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        setIsLinkDialogOpen(true);
      }
    };

    // Attach keyboard listener
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [editor]);

  // Listen for scroll-to-heading events from the outline panel
  useEffect(() => {
    if (!editor) return;

    const handleScrollToHeading = (e: Event) => {
      const { text, level, slug, id } = (e as CustomEvent).detail as {
        text?: string;
        level?: number;
        slug?: string;
        id?: string;
      };

      // Preferred: resolve by derived slug (outline heading ids ARE slugs,
      // and in-document links carry one). Accordion outline entries use an
      // "accordion:"-prefixed namespace and fall through to text matching.
      const targetSlug =
        slug ?? (id && !id.startsWith("accordion:") ? id : undefined);
      let targetPos: number | null = null;
      if (targetSlug) {
        targetPos =
          computeHeadingIds(editor.state.doc).find((h) => h.slug === targetSlug)
            ?.pos ?? null;
      }

      // Fallback: search by text + level (pre-slug event shape, accordions)
      if (targetPos === null && text !== undefined) {
        editor.state.doc.descendants((node, pos) => {
          if (targetPos !== null) return false; // Stop after first match
          if (
            node.type.name === "heading" &&
            node.attrs.level === level &&
            node.textContent.trim() === text.trim()
          ) {
            targetPos = pos;
            return false;
          }
        });
      }

      if (targetPos !== null) {
        // Expand any collapsed fold hiding the target before navigating, in
        // the same transaction batch as the selection move.
        const tr = editor.state.tr;
        expandFoldsContaining(tr, targetPos);
        if (tr.docChanged) editor.view.dispatch(tr);
        editor.chain().setTextSelection(targetPos).scrollIntoView().run();
      }
    };

    window.addEventListener("scroll-to-heading", handleScrollToHeading);
    return () => window.removeEventListener("scroll-to-heading", handleScrollToHeading);
  }, [editor]);

  // Sprint 37: Listen for image upload trigger from slash command
  useEffect(() => {
    const handleImageUpload = () => {
      fileInputRef.current?.click();
    };
    window.addEventListener("editor-image-upload", handleImageUpload);
    return () => window.removeEventListener("editor-image-upload", handleImageUpload);
  }, []);

  // /ai-image slash command opens the AiImageGenDialog. On success the
  // dialog calls onCreatedFull, which dispatches the same
  // `insert-ai-image` event the chat-tool flow uses so the image lands
  // inline at the cursor.
  useEffect(() => {
    const handleOpenAiImage = () => setAiImageDialogOpen(true);
    window.addEventListener("editor-open-ai-image", handleOpenAiImage);
    return () => window.removeEventListener("editor-open-ai-image", handleOpenAiImage);
  }, []);

  // Embedded diagram blocks (ExcalidrawBlock, MermaidBlock): when a block
  // without a contentId is clicked, it fires this event so we can create the
  // visualization ContentNode via the API and write the new id back into attrs.
  useEffect(() => {
    const handleEmbedDiagramCreate = async (e: Event) => {
      const { engine, blockId, defaultTitle, getPos, editor: blockEditor } =
        (e as CustomEvent).detail;

      // ADDRESSING GUARD (2026-08-15 regression fix): window-level event,
      // every mounted MarkdownEditor hears it. Unaddressed, each instance
      // POSTed its own visualization create (ownership scattered across
      // whichever notes happened to be mounted). The dispatching NodeView
      // carries its editor in the detail — only that instance handles it.
      if (!blockEditor || blockEditor !== editor) return;

      try {
        const response = await fetch("/api/content/content", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // API uses `engine` (not contentType) to branch into visualization creation
            engine,
            title: defaultTitle || "Untitled",
            parentId: parentId ?? null,
            // Path A: stamp ownership at creation so the drawing is bound to
            // THIS note. Any attempt to render it elsewhere falls back to
            // read-only mode (guarded on server extract + bootstrap).
            ownedByNoteId: contentId ?? null,
            role: contentId ? "referenced" : undefined,
          }),
        });

        if (!response.ok) {
          const errBody = await response.json().catch(() => ({}));
          throw new Error(errBody?.error?.message || `Failed to create visualization: ${response.status}`);
        }

        const { data: newContent } = await response.json();
        const newContentId: string = newContent.id;

        // Defensive: if the editor was destroyed during the await (Fast
        // Refresh in dev, navigation, parent remount), the direct
        // setNodeMarkup below will silently no-op — but the next render of
        // the block in the new editor picks this entry up via
        // consumePendingDiagramCreate().
        setPendingDiagramCreate(blockId, { contentId: newContentId, expanded: true });

        // Prefer the live editor from the global store; falls back to
        // closure-captured references.
        const freshEditor = contentId
          ? useEditorInstanceStore.getState().getEditor(contentId)
          : null;
        const targetEditor = freshEditor ?? blockEditor ?? editor;
        if (!targetEditor) return;

        // Only trust getPos() if we're talking to the same editor that
        // created the closure; otherwise the captured nodeview is dead.
        let targetPos: number | undefined =
          targetEditor === blockEditor && getPos ? getPos() : undefined;

        if (targetPos === undefined && blockId) {
          targetEditor.state.doc.descendants((n, p) => {
            if (n.attrs.blockId === blockId) {
              targetPos = p;
              return false;
            }
          });
        }

        if (targetPos === undefined) return;
        const node = targetEditor.state.doc.nodeAt(targetPos);
        if (!node) return;

        // Auto-expand so the canvas opens immediately after creation
        targetEditor.view.dispatch(
          targetEditor.state.tr.setNodeMarkup(targetPos, undefined, {
            ...node.attrs,
            contentId: newContentId,
            expanded: true,
          })
        );
      } catch (err: unknown) {
        clientLogger.error({
          layer: "editor",
          event: "embed_diagram_create:caught",
          summary: "embed-diagram-create event handler failed",
          attrs: { content_id: contentId ?? "unknown" },
          error: err,
        });
        toast.error("Failed to create diagram", {
          description: (err instanceof Error ? err.message : null) || "Could not create visualization",
        });
      }
    };

    window.addEventListener("embed-diagram-create", handleEmbedDiagramCreate);
    return () => window.removeEventListener("embed-diagram-create", handleEmbedDiagramCreate);
  }, [editor, parentId]);

  // NEW: create-then-insert flow. The slash command dispatches this event
  // INSTEAD of inserting the block first. We POST to create the visualization,
  // wait for the contentId, and only then insert a fully-formed block. This
  // sidesteps the collaboration sync race where an unbound block could be
  // dropped/sanitized before its contentId lands.
  useEffect(() => {
    const handleCreateDiagramBlock = async (e: Event) => {
      const { engine, defaultTitle, editor: sourceEditor } = (e as CustomEvent).detail;

      // ADDRESSING GUARD (2026-08-15 regression fix): this is a window-level
      // event and EVERY mounted MarkdownEditor hears it — the host note plus
      // one per Note Window (and one per split pane). Before this guard,
      // each instance created its own visualization (owned by ITS note!)
      // and inserted a block into ITS document: N windows meant N+1
      // mermaids scattered across unrelated notes. Only the editor the
      // slash command was typed into may handle the event.
      if (!sourceEditor || sourceEditor !== editor) return;

      const toastId = toast.loading(
        engine === "excalidraw" ? "Creating drawing…" : "Creating diagram…"
      );

      try {
        const response = await fetch("/api/content/content", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            engine,
            title: defaultTitle || "Untitled",
            parentId: parentId ?? null,
            ownedByNoteId: contentId ?? null,
            role: contentId ? "referenced" : undefined,
          }),
        });

        if (!response.ok) {
          const errBody = await response.json().catch(() => ({}));
          throw new Error(errBody?.error?.message || `Failed to create visualization: ${response.status}`);
        }

        const { data: newContent } = await response.json();
        const newContentId: string = newContent.id;

        // Look up the LIVE editor from the global store. This survives Fast
        // Refresh / parent remount — unlike the closure-captured `editor`.
        const liveEditor = contentId
          ? useEditorInstanceStore.getState().getEditor(contentId)
          : editor;

        if (!liveEditor) {
          toast.dismiss(toastId);
          toast.error("Editor unavailable", {
            description: "Couldn't insert the diagram block. Created visualization is in your file tree.",
          });
          return;
        }

        // Insert a fully-formed block. Since contentId is already set,
        // there's no follow-up upgrade step and no race window.
        const blockType = engine === "excalidraw" ? "excalidrawBlock" : "mermaidBlock";
        liveEditor.chain().focus().insertContent({
          type: blockType,
          attrs: {
            blockId: crypto.randomUUID(),
            contentId: newContentId,
            title: defaultTitle || "Untitled",
            expanded: true,
          },
        }).run();
        toast.dismiss(toastId);
      } catch (err: unknown) {
        clientLogger.error({
          layer: "editor",
          event: "create_diagram_block:caught",
          summary: "create-diagram-block event handler failed",
          attrs: { content_id: contentId ?? "unknown" },
          error: err,
        });
        toast.dismiss(toastId);
        toast.error("Failed to create diagram", {
          description: (err instanceof Error ? err.message : null) || "Could not create visualization",
        });
      }
    };

    window.addEventListener("create-diagram-block", handleCreateDiagramBlock);
    return () => window.removeEventListener("create-diagram-block", handleCreateDiagramBlock);
  }, [editor, parentId, contentId]);

  // Sprint 42: Listen for AI-generated image insertion at cursor position
  useEffect(() => {
    if (!editor) return;

    const handleInsertAiImage = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const { src, alt, contentId: imgContentId, source } = detail;

      editor
        .chain()
        .focus()
        .setImage({
          src,
          alt: alt || "AI generated image",
          contentId: imgContentId || null,
          source: source || "ai-generated",
        } as EditorImageAttrs)
        .run();
    };

    window.addEventListener("insert-ai-image", handleInsertAiImage);
    return () => window.removeEventListener("insert-ai-image", handleInsertAiImage);
  }, [editor]);

  // Audio subsystem: insert an AI-generated speech clip at the cursor as an
  // `audioEmbed` block. Mirrors the insert-ai-image flow above.
  useEffect(() => {
    if (!editor) return;

    const handleInsertAiAudio = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const { src, filename, mimeType, durationSeconds, autoplayOnFlip } = detail;

      editor
        .chain()
        .focus()
        .insertContent({
          type: "audioEmbed",
          attrs: {
            blockId: crypto.randomUUID(),
            src,
            filename: filename ?? "AI speech",
            mimeType: mimeType ?? null,
            durationSeconds: durationSeconds ?? null,
            autoplayOnFlip: autoplayOnFlip ?? false,
          },
        })
        .run();
    };

    window.addEventListener("insert-ai-audio", handleInsertAiAudio);
    return () => window.removeEventListener("insert-ai-audio", handleInsertAiAudio);
  }, [editor]);

  // Sprint 37: Insert image from file — shared by paste, drop, and file input.
  // Immediately shows a blob URL placeholder, uploads async, then swaps src.
  // NOTE: editorProps handlers use insertImageFromFileRef (not this directly)
  // because useEditor freezes editorProps at first render when editor is null.
  const insertImageFromFile = useCallback(
    (file: File) => {
      if (!editor) return;

      const blobUrl = URL.createObjectURL(file);

      // Insert placeholder image immediately for instant feedback
      editor
        .chain()
        .focus()
        .setImage({
          src: blobUrl,
          alt: file.name,
          uploading: true,
          source: "user-uploaded",
        } as EditorImageAttrs)
        .run();

      // Upload in the background
      uploadImage(file, parentId ?? null)
        .then(({ contentId: imgContentId, downloadUrl }) => {
          // Find the placeholder node by its blob URL and update it
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === "image" && node.attrs.src === blobUrl) {
              editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  src: downloadUrl,
                  contentId: imgContentId,
                  uploading: false,
                })
              );
              return false; // stop traversal
            }
          });
          URL.revokeObjectURL(blobUrl);
        })
        .catch((err) => {
          // Remove the placeholder node on failure
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === "image" && node.attrs.src === blobUrl) {
              editor.view.dispatch(
                editor.state.tr.delete(pos, pos + node.nodeSize)
              );
              return false;
            }
          });
          URL.revokeObjectURL(blobUrl);
          toast.error(`Image upload failed: ${err instanceof Error ? err.message : String(err)}`);
        });
    },
    [editor, parentId]
  );
  insertImageFromFileRef.current = insertImageFromFile;

  // ⇧⌘V with image(s): OCR each in turn and insert only the text. A failed or
  // empty read offers "Paste image instead", which runs the normal upload.
  useEffect(() => {
    installPasteModifierTracker();
    pasteImagesAsTextRef.current = (files: File[], engine: "local" | "ai" = "local") => {
      if (!editor) return;
      void (async () => {
        for (const file of files) {
          await pasteImageAsText(editor, file, {
            pasteImageInstead: () => insertImageFromFile(file),
            engine,
          });
        }
      })();
    };
  }, [editor, insertImageFromFile]);

  // Sprint 37: Handle file input change (image selected from file picker)
  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      insertImageFromFile(file);
      // Reset file input so the same file can be selected again
      e.target.value = "";
    },
    [insertImageFromFile]
  );

  /**
   * Run the pending debounced save NOW, if there is one.
   *
   * This used to be a cancel. The cancel was the March 2026 fix for a stale
   * timer writing Doc A's body over Doc B after a fast tab switch — but the
   * save has since been snapshotted (target id + callback captured at edit
   * time), which removes that hazard on its own. What the cancel still did
   * was lose work: a continuous edit followed by a tab switch inside the 2s
   * debounce dropped the WHOLE edit, because the timer reset on every
   * keystroke and never fired. The charter Notes editor unmounts on every tab
   * switch, so charter bodies were the worst case (2026-09-15).
   */
  const flushPendingSave = useCallback((opts: { keepalive?: boolean } = {}) => {
    const pending = pendingSaveRef.current;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    pendingSaveRef.current = null;
    if (!pending) return;
    clientLogger.info({
      layer: "editor",
      event: "autosave:flushed",
      summary: `pending autosave flushed (${opts.keepalive ? "page hiding" : "unmount/navigation"})`,
      attrs: { content_id: contentIdRef.current ?? "unknown", keepalive: Boolean(opts.keepalive) },
    });
    void pending({ flush: true, ...opts });
  }, []);

  // Flush the pending save when contentId changes (pane navigated) or on
  // unmount (tab switch, Notes section collapsed).
  useEffect(() => {
    return () => {
      flushPendingSave();
    };
  }, [contentId, flushPendingSave]);

  // Unmount never fires when the page itself goes away — reload, close tab,
  // navigate off-site. `pagehide` is the signal for that, and
  // `visibilitychange → hidden` is the more reliable one on mobile Safari.
  // Both flush with keepalive so the request outlives the page.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHide = () => flushPendingSave({ keepalive: true });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushPendingSave]);

  // AI highlight visibility — controlled by settings toggle
  const showAiHighlight = useSettingsStore((s) => s.ai?.showAiHighlight ?? true);

  return (
    <div
      ref={viewportRef}
      className={`flex flex-col h-full ${className} ${showAiHighlight ? "" : "ai-highlight-hidden"}`}
    >
      {collaborationEnabled && collaborationNotice && !isCollaborationBooting ? (
        <div
          className={
            isCollaborationEditBlocked
              ? "border-b border-red-500/20 bg-red-500/10 px-4 py-2 text-sm text-red-700 dark:text-red-400"
              : "border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300"
          }
        >
          {isCollaborationEditBlocked ? "Editing blocked" : "Collaboration notice"}:{" "}
          {collaborationNotice}
        </div>
      ) : null}
      {isCollaborationBooting ? (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
          {collaborationBootMessage}
        </div>
      ) : null}
      {isCollaborationConnecting ? (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">
          Connecting collaborative editor...
        </div>
      ) : null}
      {collaborationEnabled && runtimeRecoveredAt !== null && !collaborationNotice && !isCollaborationConnecting ? (
        // The warnings above clear the moment the document is back in sync;
        // say so, briefly, instead of letting them just vanish.
        <div
          role="status"
          className="border-b border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700 dark:text-emerald-300"
        >
          Reconnected — your changes are synced.
        </div>
      ) : null}
      {collaborationEnabled && runtimeRemoteWriteMergedAt !== null && !collaborationNotice && !isCollaborationConnecting ? (
        // The merge already kept both sides; this only says it happened, so a
        // rewrite made by an agent while this tab was asleep or offline never
        // silently reshapes text the user was editing. The version before that
        // change is in the note's history (conversion backup, #297).
        <div
          role="status"
          className="border-b border-sky-500/20 bg-sky-500/10 px-4 py-2 text-sm text-sky-700 dark:text-sky-300"
        >
          Merged with a change made outside this tab while it was detached — your edits were kept. The version before that change is in this note&apos;s history.
        </div>
      ) : null}
      {/* Sprint 37: Hidden file input for image upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Editor — React-level drag handlers as primary drop zone for external files.
          ProseMirror's handleDrop doesn't always receive external file drops (browser
          may not fire 'drop' on the contenteditable). React handlers on the wrapper
          catch drops reliably regardless of where they land in the editor area. */}
      <div
        ref={editorScrollRef}
        className="relative flex-1 overflow-y-auto"
        onDragStart={() => {
          // A drag ProseMirror just started here: recorded so another note's
          // editor can take it (cross-editor-move.ts).
          if (editor) recordEditorDrag(editor, contentId ?? null);
        }}
        onDragEnd={() => {
          // Dropped nowhere that took it (or cancelled): forget it. A drop
          // that took it already did; this fires after the drop.
          const drag = useEditorDragStore.getState().drag;
          if (drag && drag.editor === editor) useEditorDragStore.getState().clear();
        }}
        onDragOver={(e) => {
          const isFile = e.dataTransfer.types.includes("Files");
          const isAiImage = e.dataTransfer.types.includes("application/x-dg-ai-image");
          const isInternalPMDrag = editor
            ? !!(editor.view as unknown as { dragging: unknown }).dragging
            : false;
          // Content dragged out of another note's editor lands here too.
          const foreign = foreignEditorDrag(editor);
          if (isFile || isAiImage || isInternalPMDrag || foreign) {
            e.preventDefault();
            e.dataTransfer.dropEffect =
              isInternalPMDrag || foreign?.move ? "move" : "copy";
          }
        }}
        onDragEnter={(e) => {
          const isFile = e.dataTransfer.types.includes("Files");
          const isAiImage = e.dataTransfer.types.includes("application/x-dg-ai-image");
          const isInternalPMDrag = editor
            ? !!(editor.view as unknown as { dragging: unknown }).dragging
            : false;
          const foreign = foreignEditorDrag(editor);
          if (isFile || isAiImage || isInternalPMDrag || foreign) {
            e.preventDefault();
            e.dataTransfer.dropEffect =
              isInternalPMDrag || foreign?.move ? "move" : "copy";
          }
        }}
        onContextMenu={(e) => {
          // A chat block is not note text: its menu is the browser's own.
          if (isInChatBlock(e.target)) return;
          // In the browser-extension iframe, the custom context-menu portal
          // isn't mounted — bail out so the browser's native menu shows.
          if (isEmbedMode) return;
          // Modifier key = let browser show its native context menu (spell-check, inspect, etc.)
          if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
          // Allow the browser's native context menu when the dev "Inspect Element" action re-fires it
          const w = window as Window & { __passNativeContextMenu?: boolean };
          if (w.__passNativeContextMenu) {
            w.__passNativeContextMenu = false;
            return;
          }
          e.preventDefault();
          const hasSelection = editor ? !editor.state.selection.empty : false;
          openMenu(
            "main-editor",
            { x: e.clientX, y: e.clientY },
            { hasSelection, contextTarget: e.target, contextX: e.clientX, contextY: e.clientY }
          );
        }}
        onDrop={(e) => {
          // A file dropped on a chat block's composer is the chat's attachment.
          if (isInChatBlock(e.target)) return;
          // Sprint 42: Handle AI image drop from chat
          const aiImageData = e.dataTransfer.getData("application/x-dg-ai-image");
          if (aiImageData && editor) {
            e.preventDefault();
            e.stopPropagation();
            try {
              const parsed = JSON.parse(aiImageData);
              const { src, alt, contentId: imgContentId, source } = parsed;
              const imageAttrs = {
                src,
                alt: alt || "AI generated image",
                contentId: imgContentId || null,
                source: source || "ai-generated",
              };

              // Convert drop coordinates to a ProseMirror document position
              const dropPos = editor.view.posAtCoords({
                left: e.clientX,
                top: e.clientY,
              });

              if (dropPos) {
                editor
                  .chain()
                  .focus()
                  .insertContentAt(dropPos.pos, {
                    type: "image",
                    attrs: imageAttrs,
                  })
                  .run();
              } else {
                // Fallback: insert at current cursor position
                editor
                  .chain()
                  .focus()
                  .setImage(imageAttrs as EditorImageAttrs)
                  .run();
              }
            } catch (err) {
              clientLogger.error({
                layer: "editor",
                event: "ai_image_drop:caught",
                summary: "ai image drop handler failed",
                attrs: { content_id: contentId ?? "unknown" },
                error: err,
              });
            }
            return;
          }

          const files = Array.from(e.dataTransfer.files);
          const imageFiles = files.filter((f) => f.type.startsWith("image/"));
          if (imageFiles.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            for (const file of imageFiles) {
              insertImageFromFile(file);
            }
            return;
          }

          // Content dragged out of ANOTHER note's editor (another pane, or a
          // tab opened by hovering it): insert it here, remove it there.
          if (
            editor &&
            dropForeignEditorDrag(editor, contentId ?? null, { left: e.clientX, top: e.clientY })
          ) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }

          // Internal ProseMirror drag (node move): React's onDrop fires before PM's
          // native listener on view.dom, so view.dragging is still set here. We can't
          // reliably re-dispatch through PM's event pipeline (posAtCoords may return
          // null on a re-entrant synthetic dispatch), so we replicate PM's handleDrop
          // logic directly: find the insert position, delete the source if it's a move,
          // then insert the slice at the mapped position.
          if (editor) {
            type DraggingState = {
              slice: Slice;
              move: boolean;
              node: NodeSelection | null;
            };
            const pmDragging = (editor.view as unknown as { dragging: DraggingState | null }).dragging;
            if (pmDragging) {
              e.preventDefault();
              const { move, node: draggingNode } = pmDragging;
              // The document's own content, not ProseMirror's drag slice —
              // that one went through `transformCopied` (clipboard.ts),
              // which rewrites image sources to public links for pasting
              // OUTSIDE the app; a move within the note must not change them.
              const slice = draggingNode
                ? editor.state.doc.slice(draggingNode.from, draggingNode.to)
                : editor.state.selection.content();
              const eventPos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
              if (eventPos) {
                const { state } = editor.view;
                const tr = state.tr;
                // Find the best drop target on the original doc before any deletions
                const insertPos = dropPoint(state.doc, eventPos.pos, slice) ?? eventPos.pos;
                // Delete the original node when this is a move (not a copy)
                if (move && draggingNode) {
                  tr.delete(draggingNode.from, draggingNode.to);
                } else if (move) {
                  tr.deleteSelection();
                }
                // Map the insertion point through any preceding deletions
                const pos = tr.mapping.map(insertPos);
                const isNodeSlice =
                  slice.openStart === 0 &&
                  slice.openEnd === 0 &&
                  slice.content.childCount === 1;
                if (isNodeSlice && slice.content.firstChild) {
                  tr.replaceRangeWith(pos, pos, slice.content.firstChild);
                } else {
                  tr.replaceRange(pos, pos, slice);
                }
                (editor.view as unknown as { dragging: null }).dragging = null;
                editor.view.focus();
                editor.view.dispatch(tr);
              }
            }
          }
        }}
      >
        {/* data-content-id: lets editor plugins find the note they render when
            the instance registry (one editor per content id) cannot — the same
            note open in two panes (comment-plugin's contentIdOfEditor). */}
        <EditorContent editor={editor} data-content-id={contentId ?? undefined} />
        {cursorLabels.length > 0 ? (
          <div className="pointer-events-none absolute inset-0 z-30">
            {cursorLabels.map((label) => (
              <div
                key={label.clientId}
                className="dg-collaboration-caret-floating-label"
                style={{
                  "--collaborator-color": label.color,
                  left: label.left + 8,
                  top: Math.max(label.top - 28, 4),
                } as CSSProperties}
              >
                {label.name}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Bubble Menu - floating toolbar on text selection */}
      <BubbleMenu
        editor={editor}
        contentId={contentId ?? null}
        onLinkClick={() => setIsLinkDialogOpen(true)}
      />

      {/* Table Bubble Menu - floating toolbar for table editing */}
      <TableBubbleMenu editor={editor} />

      {/* Image Bubble Menu - size presets, alt text, delete */}
      <ImageBubbleMenu editor={editor} />

      {/* Link Dialog (Cmd+K) */}
      <LinkDialog
        editor={editor}
        open={isLinkDialogOpen}
        onOpenChange={setIsLinkDialogOpen}
      />

      {/* Template / Snippet pickers — event-driven, no props needed */}
      <TemplatePicker editor={editor} />
      <SnippetPicker editor={editor} />

      {/* "Move to Note" target picker — event-driven, addressed to THIS editor */}
      <MoveSelectionPicker editor={editor} />

      {/* /ai-image slash command target — mounted only when triggered.
          The new image becomes "referenced" (hidden behind the
          show-referenced toggle) and is auto-inserted inline at the
          cursor via the existing insert-ai-image event listener. */}
      {aiImageDialogOpen && (
        <AiImageGenDialog
          parentId={null}
          onClose={() => setAiImageDialogOpen(false)}
          onCreatedFull={({ contentId: imgId, url, prompt }) => {
            window.dispatchEvent(
              new CustomEvent("insert-ai-image", {
                detail: {
                  src: url,
                  alt: prompt || "AI generated image",
                  contentId: imgId,
                  source: "ai-generated",
                },
              }),
            );
          }}
        />
      )}
    </div>
  );
}
