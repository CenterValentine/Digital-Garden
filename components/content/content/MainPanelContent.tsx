/**
 * Main Panel Content (Client Component)
 *
 * Shows editor for selected note or welcome screen.
 * M5: TipTap editor integration with auto-save.
 * M9: Debug panel for TipTap document inspection (development mode only)
 */

"use client";

import { createElement, useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  sameProjectedText,
  sameCanonicalJson,
} from "@/lib/domain/content/conflict-diff";
import { noteSaveBody, type SaveMeta } from "@/lib/domain/content/save-meta";
import { useProjectedLayout } from "@/components/common/useProjectedLayout";
import { usePathname } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { ToolSurfaceProvider } from "@/lib/domain/tools";
import { InboxMainWorkspace } from "@/components/client/inbox/InboxMainWorkspace";
import { DmThreadTab } from "@/components/client/inbox/DmThreadTab";
import { clientLogger } from "@/lib/core/logger/client";
import { tracedFetch } from "@/lib/core/logger/client-fetch";
import { triggerBlobDownload } from "@/lib/core/download";
import { ContentToolbar } from "../toolbar";
import { ToolDebugPanel } from "../toolbar/ToolDebugPanel";
import type { ContentType as ToolContentType } from "@/lib/domain/tools";
import { toast } from "sonner";
import { Allotment } from "allotment";
import {
  getPaneActiveContentId,
  getPaneActiveTab,
  useContentStore,
  type WorkspacePaneId,
} from "@/state/content-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { useTreeRevealStore } from "@/state/tree-reveal-store";
import { usePageTemplateStore } from "@/state/page-template-store";
import {
  useSaveConflictStore,
  stashConflictDraft,
  loadConflictDraft,
  clearConflictDraft,
} from "@/state/save-conflict-store";
import { SaveConflictBanner } from "./SaveConflictBanner";
import { SaveConflictDiff } from "./SaveConflictDiff";
import { ContentPathBreadcrumb } from "./ContentPathBreadcrumb";
import { AddDescriptionButton, DescriptionText } from "../description/Description";
import { EditorSkeleton } from "@/components/content/skeletons/EditorSkeleton";
import { useTreeStateStore } from "@/state/tree-state-store";
import {
  listExtensionLinkAnchors,
  suggestExtensionLinkAnchors,
  suggestExtensionLinkTargets,
  resolveExtensionVirtualContentType,
  useExtensionContentViewer,
  useExtensionMainWorkspace,
} from "@/lib/extensions/client-registry";
import { useEditorStatsStore } from "@/state/editor-stats-store";
import { useOutlineStore } from "@/state/outline-store";
import { useDebugViewStore } from "@/state/debug-view-store";
// Code-split the editor module so its ~200-400KB of JS (TipTap, all extensions,
// y-prosemirror, lowlight, etc.) downloads in parallel with the content fetch
// instead of blocking initial paint. ssr:false because the editor is a heavy
// client component with no useful server render — keeping it out of the RSC
// payload also shrinks the HTML.
import dynamic from "next/dynamic";
const MarkdownEditor = dynamic(
  () => import("../editor/MarkdownEditor").then((m) => ({ default: m.MarkdownEditor })),
  { ssr: false },
);
const ExpandableEditor = dynamic(
  () => import("../editor/ExpandableEditor").then((m) => ({ default: m.ExpandableEditor })),
  { ssr: false },
);
// Code and HTML items (a Live Demo's files, garden_write_code output). Lazy:
// CodeMirror only loads when one is opened.
const CodeContentViewer = dynamic(() => import("../viewer/CodeContentViewer"), { ssr: false });
import { FileViewer } from "../viewer/FileViewer";
import { FolderViewer } from "../viewer/FolderViewer";
import { useCharterIdsStore } from "@/state/charter-ids-store";
import { useHolderIdsStore } from "@/state/holder-ids-store";
import { useContentsSection } from "@/state/contents-section-store";
import { contentDetailUrl } from "@/state/content-tree-version-store";
import { isCharterNote } from "@/lib/domain/content/charter-container";

type FolderViewMode = "list" | "gallery" | "kanban" | "dashboard" | "canvas";
// Stable identity: FolderViewer resyncs its local prefs whenever this prop
// changes, so a fresh `{}` per render would reset them.
const EMPTY_VIEW_PREFS: Record<string, unknown> = {};
import { ExternalViewer } from "../viewer/ExternalViewer";
import { ChatViewer } from "../viewer/ChatViewer";
import { VisualizationViewer } from "../viewer/VisualizationViewer";
import { DataTableViewer } from "../data/DataTableViewer";
import { DataRowPropertyHeader } from "@/components/content/data/DataRowPropertyHeader";
import { DataViewer } from "../viewer/DataViewer";
import { HopeViewer } from "../viewer/HopeViewer";
import { WorkflowViewer } from "../viewer/WorkflowViewer";
import { DebugViewToggle } from "../viewer/DebugViewToggle";
import { JSONDebugView } from "../viewer/debug/JSONDebugView";
import { TreeDebugView } from "../viewer/debug/TreeDebugView";
import { MarkdownDebugView } from "../viewer/debug/MarkdownDebugView";
import { MetadataDebugView } from "../viewer/debug/MetadataDebugView";
import type { JSONContent } from "@tiptap/core";
import type { EditorStats } from "../editor/MarkdownEditor";
import type { OutlineHeading } from "@/lib/domain/content/outline-extractor";
import { extractOutline } from "@/lib/domain/content/outline-extractor";
import { useViewportMemory } from "@/lib/domain/content/use-viewport-memory";
import {
  effectAppliesWarmFacts,
  isTempContentId,
  needsRenderWarmPaint,
  showsLoadingSkeleton,
  TEMP_CONTENT_LOST_MESSAGE,
  TEMP_CONTENT_WAIT_MS,
} from "@/lib/domain/content/pane-paint";
import {
  cacheTabPayload,
  invalidateTabPayload,
  readTabPayload,
  shouldApplyRevalidation,
} from "@/lib/domain/content/tab-payload-cache";
import { readFillRecord } from "@/lib/domain/ai/docx-templates/record";
import { useDocxFillStore } from "@/state/docx-fill-store";
import { getViewerExtensions } from "@/lib/domain/editor/extensions-client";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import { resolveWikiLinkTarget } from "@/lib/domain/editor/wiki-link-resolve";
import type { WikiLinkClickTarget } from "@/lib/domain/editor/extensions/wiki-link";
import { SaveAsPageTemplateDialog } from "../dialogs/SaveAsPageTemplateDialog";
import { useNotesPanelStore } from "@/state/notes-panel-store";
import { setDocumentDates } from "@/lib/domain/editor/extensions/inline-timestamp";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/client/ui/tooltip";
import {
  getContentCollaborationCapability,
  useCollaborationRuntime,
} from "@/lib/domain/collaboration/runtime";
// Import directly from the module (NOT the `@/lib/domain/content` barrel):
// the barrel re-exports syncContentTags → lib/database/client (Prisma), which
// would drag a server-only module into this client bundle. markdown.ts is
// Prisma-free.
import { tiptapToMarkdown, markdownToTiptapResult } from "@/lib/domain/content/markdown";
import { useEditorInstanceStore } from "@/state/editor-instance-store";
import { MarkdownSourceView } from "../editor/MarkdownSourceView";
import { useContentFullscreenStore } from "@/state/content-fullscreen-store";
import { useContentAnchorStore } from "@/state/content-anchor-store";
import { useIsMobileLayout } from "@/components/common/useViewport";

import { setLinkAnchorLister, setLinkAnchorSuggester, setLinkTargetCreator } from "@/lib/domain/content/link-anchor";
import { listCommentAnchors } from "@/lib/domain/content/comment-link-anchors";
import {
  noteAdoptServerVersion,
  noteBodyHash,
  noteCached,
  noteLoaded,
  noteSaved,
  noteSaveGeneration,
  runNoteSave,
} from "@/lib/domain/content/note-save-coordinator";
import { listDatabaseColumnAnchors } from "@/lib/domain/data/column-link-anchors";

interface ContentResponse {
  success: boolean;
  data: {
    id: string;
    title: string;
    slug: string;
    parentId: string | null;
    contentType: string;
    isPublished: boolean;
    customIcon?: string | null;
    iconColor?: string | null;
    createdAt?: string;
    updatedAt?: string;
    // Path A: populated when this visualization is owned by a note.
    ownedByNoteId?: string | null;
    /** Set when this node is a database row's page (plan Phase 5). */
    promotedFromRow?: {
      rowId: string;
      tableId: string;
      tableTitle: string;
    } | null;
    role?: "primary" | "referenced";
    ownedByNote?: { id: string; title: string } | null;
    /** Live non-reference children (app/api/content/content/[id]). */
    heldCount?: number;
    /** Code / HTML items — CodeContentViewer. */
    code?: { code: string; language: string; bodyHash?: string };
    html?: { html: string; bodyHash?: string };
    enclosingDemo?: { id: string; title: string } | null;
    note?: {
      tiptapJson: JSONContent | null; // Persisted from Prisma Json field
      searchText: string;
      metadata: Record<string, unknown>;
      // Optimistic-concurrency baseline echoed back as If-Match on PATCH.
      bodyHash?: string;
    };
    folder?: {
      viewMode: string;
      sortMode: string | null;
      viewPrefs: Record<string, unknown>;
      includeReferencedContent: boolean;
    };
    external?: {
      url: string;
      subtype: string | null;
      resourceType?: string | null;
      preview: Record<string, unknown>;
    };
    chat?: {
      messages: Array<{ role: string; content: string; timestamp: string }>;
    };
    visualization?: {
      engine: string;
      config: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    data?: {
      mode: string;
      source: Record<string, unknown>;
      schema: Record<string, unknown>;
    };
    hope?: {
      kind: string;
      status: string;
      description: string | null;
    };
    workflow?: {
      engine: string;
      definition: Record<string, unknown>;
      enabled: boolean;
    };
    file?: {
      mimeType: string;
    };
  };
  error?: {
    code: string;
    message: string;
  };
}

interface ShareGrant {
  id: string;
  contentId: string;
  userId: string;
  accessLevel: "view" | "edit" | string;
  grantedAt: string;
  expiresAt: string | null;
  user: {
    id: string;
    email: string | null;
    username: string | null;
  };
}

interface ShareGrantsResponse {
  success: boolean;
  data?: {
    content: {
      id: string;
      title: string;
      isPublished: boolean;
    };
    grants: ShareGrant[];
  };
  error?: {
    message?: string;
  };
}

interface MainPanelContentProps {
  paneId: WorkspacePaneId;
  // Server-side pre-fetched content for the URL-named selection on cold
  // page render. When the active tab's id matches initialContent.id on
  // first effect run, we hydrate state from it without a fetch — see
  // the consumedInitialContentRef gate inside the load effect.
  initialContent?: ContentDetailResponseLike | null;
}

// Loosely typed alias for the SSR-passed payload. Dates over the RSC wire
// arrive as Date objects (RSC supports Date serialization), but downstream
// code already coerces via `new Date(...)`, so we accept either shape.
type ContentDetailResponseLike = {
  id: string;
  title: string;
  slug: string;
  parentId: string | null;
  contentType: string;
  isPublished: boolean;
  customIcon?: string | null;
  iconColor?: string | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  deletedAt?: string | Date | null;
  ownedByNote?: { id: string; title: string } | null;
  note?: {
    tiptapJson: unknown;
    searchText: string;
    metadata: Record<string, unknown>;
    bodyHash?: string;
  };
  folder?: unknown;
  external?: unknown;
  chat?: unknown;
  visualization?: unknown;
  data?: unknown;
  hope?: unknown;
  workflow?: unknown;
};

interface PageTemplateResponse {
  id: string;
  title: string;
  tiptapJson: unknown;
  categoryId: string;
  categoryName: string;
  userId: string | null;
  isSystem: boolean;
  defaultTitle: string | null;
  customIcon: string | null;
  iconColor: string | null;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

/** Width of the collapsed left icon rail (ResizablePanels' hidden mode, w-12). */
const LEFT_RAIL_WIDTH_PX = 48;

const EMPTY_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

/**
 * The note body a payload carries, as the editor will take it — or the empty
 * document when the payload has none, is malformed, or fails to parse. Pure:
 * no logging, no state, so it can run during render (the warm paint) as well
 * as in the load effect. The flags let the effect log what happened.
 */
function parseNotePayload(data: ContentResponse["data"]): {
  json: JSONContent;
  rewrittenCount: number;
  problem: "invalid_structure" | "parse_failed" | null;
} {
  if (!data.note?.tiptapJson) return { json: EMPTY_DOC, rewrittenCount: 0, problem: null };
  try {
    const content =
      typeof data.note.tiptapJson === "string"
        ? JSON.parse(data.note.tiptapJson)
        : data.note.tiptapJson;
    if (!content || typeof content !== "object" || !content.type) {
      return { json: EMPTY_DOC, rewrittenCount: 0, problem: "invalid_structure" };
    }
    const sanitized = sanitizeTipTapJsonWithExtensions(
      content as JSONContent,
      getViewerExtensions()
    );
    return { json: sanitized.json, rewrittenCount: sanitized.rewritten.length, problem: null };
  } catch {
    return { json: EMPTY_DOC, rewrittenCount: 0, problem: "parse_failed" };
  }
}

export function MainPanelContent({ paneId, initialContent = null }: MainPanelContentProps) {
  const pathname = usePathname();
  const isEmbedMode = pathname?.startsWith("/embed/") ?? false;


  const { activeView, setActiveView } = useLeftPanelViewStore();
  const { position: notesPanelPosition } = useNotesPanelStore();
  const activePaneId = useContentStore((state) => state.activePaneId);
  const layoutMode = useContentStore((state) => state.layoutMode);
  const selectedContentId = useContentStore((state) =>
    getPaneActiveContentId(state, paneId)
  );
  // The "Contents" section under a folder's notes / a charter's body. The
  // tree's charter set follows Mark/Unmark live; the payload's flag covers a
  // charter the scoped tree doesn't show.
  const charterInTree = useCharterIdsStore((s) =>
    selectedContentId ? s.ids.has(selectedContentId) : false,
  );
  const folderContents = useContentsSection(selectedContentId, "folder");
  const noteContents = useContentsSection(selectedContentId, "note");
  // Whether the note holds anything (state/holder-ids-store.ts): the tree is
  // the live truth when it has the note; otherwise the content response's
  // count (a note the scoped tree doesn't show).
  const noteKnownToTree = useHolderIdsStore((s) =>
    selectedContentId ? s.known.has(selectedContentId) : false,
  );
  const noteHoldsInTree = useHolderIdsStore((s) =>
    selectedContentId ? s.holders.has(selectedContentId) : false,
  );

  // Full screen (content toolbar): this panel fills the window. Leaving the
  // browser's full screen (Esc, F11), pressing Esc, switching content or
  // unmounting leaves ours too.
  const contentFullscreen = useContentFullscreenStore(
    (s) => s.active && !!selectedContentId && s.contentId === selectedContentId
  );
  // Same predicate that picks the layout (ConditionalNotesLayout): a landscape
  // phone is mobile here too, so it is not given a rail inset it doesn't draw.
  const isMobileLayout = useIsMobileLayout();
  const fullscreenLeftInset = isMobileLayout ? 0 : LEFT_RAIL_WIDTH_PX;
  useEffect(() => {
    if (!contentFullscreen) return;
    const store = useContentFullscreenStore.getState;
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && store().enteredBrowser) store().exit();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement && !event.defaultPrevented) store().exit();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("keydown", onKey);
      store().exit();
    };
  }, [contentFullscreen]);
  const activeTab = useContentStore((state) => getPaneActiveTab(state, paneId));
  const activeTabId = activeTab?.id ?? null;
  const isPageTemplateTab = activeTab?.contentType === "page-template";
  const setSelectedContentId = useContentStore((state) => state.setSelectedContentId);
  const setSelectedContentType = useContentStore((state) => state.setSelectedContentType);
  const updateContentTab = useContentStore((state) => state.updateContentTab);
  const pinContentTab = useContentStore((state) => state.pinContentTab);
  const closeContentTabs = useContentStore((state) => state.closeContentTabs);
  const { setStats, setLastSaved, setIsSaving, setHasUnsavedChanges, reset: resetStats } = useEditorStatsStore();
  const { setOutline } = useOutlineStore();
  const { isDebugPanelVisible, toggleDebugPanel, setDebugPanelVisible, viewMode } = useDebugViewStore();
  const isActivePane = activePaneId === paneId;
  const isMultiPane = layoutMode !== "single";
  // What the workspace RENDERS (intent projected — the side panel bans quad,
  // the focus route is single), not the stored intent: a quad pane is small,
  // so its title header goes compact (globals.css `.doc-title-header[data-compact]`).
  const isQuadPane = useProjectedLayout(layoutMode) === "quad";
  const [noteContent, setNoteContent] = useState<JSONContent | null>(null);
  // ── Markdown source-view (v3.2 T2) ──────────────────────────────────────
  // Toggle between the rich-text editor and an editable markdown *source*
  // view. `sourceDraft` holds the textarea's markdown while the mode is on;
  // applying re-parses via the T1-hardened converter and writes through the
  // collab-correct path (see applySourceMode below). Reset on navigation so a
  // stale draft can never be applied to a different note.
  const [sourceMode, setSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState("");
  const [noteTitle, setNoteTitle] = useState<string>("");
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  // Conflict comparison. Holds the SERVER copy; "mine" comes from the live
  // conflict record, which now tracks the editor on every refused save.
  const [conflictDiff, setConflictDiff] = useState<{
    open: boolean;
    theirs: JSONContent | null;
    theirsUpdatedAt: string | null;
    loading: boolean;
    error: string | null;
  }>({ open: false, theirs: null, theirsUpdatedAt: null, loading: false, error: null });
  const [contentCustomIcon, setContentCustomIcon] = useState<string | null>(null);
  const [contentIconColor, setContentIconColor] = useState<string | null>(null);
  const [contentType, setContentType] = useState<string | null>(null);
  // File payload MIME type — lets an extension claim a file viewer by format
  // (e.g. the reader owns application/epub+zip).
  const [contentMimeType, setContentMimeType] = useState<string | null>(null);
  // External payload resourceType — lets an extension claim a kind of link
  // node (the reader owns resourceType "scripture": scripture sessions).
  const [contentExternalResourceType, setContentExternalResourceType] = useState<string | null>(null);
  // Which content id the type fields above describe. They update only when
  // that content's load commits, so between a switch and the new load they
  // still describe the PREVIOUS item — extension viewers must not match the
  // new id on them (an EPUB's "file"+mime opened the next item — a scripture
  // session, a note — in the book reader: "This book could not be found").
  const [contentTypeFor, setContentTypeFor] = useState<string | null>(null);
  const [contentParentId, setContentParentId] = useState<string | null>(null);
  const [contentIsPublished, setContentIsPublished] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- TODO(any-epic-phase-3d): payload is a discriminated union (folder/note/external/chat/viz/data/hope/workflow) — model as `ContentPayload` union in api-types.ts and switch each viewer branch to a narrowed value
  const [contentData, setContentData] = useState<any>(null);
  // Promotion provenance (DATABASE-CONTENT-TYPE-PLAN Phase 5): when the open
  // node is a database row's page, the breadcrumb below keeps it from
  // reading as an orphan note with a strange title.
  const [promotedFromRow, setPromotedFromRow] = useState<{
    rowId: string;
    tableId: string;
    tableTitle: string;
    /** "referenced" pages offer graduation into the tree from the banner. */
    role: "primary" | "referenced";
  } | null>(null);
  // Path A: when this ContentNode is a visualization owned by a note, the
  // standalone viewer is read-only. Non-null means "this is an embedded
  // drawing; edits happen in the owning note."
  const [ownedByNote, setOwnedByNote] = useState<{ id: string; title: string } | null>(null);
  // A charter note holds content (lib/domain/content/charter-container.ts):
  // its payload's charter flag, and the view it keeps of what it holds (its
  // FolderPayload, when it has one — the same row a folder's view lives in).
  const [payloadSaysCharter, setPayloadSaysCharter] = useState(false);
  const [payloadHeldCount, setPayloadHeldCount] = useState(0);
  const [noteContentsView, setNoteContentsView] =
    useState<ContentResponse["data"]["folder"] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which content id the warm (cached) payload was applied for DURING RENDER
  // — see the derived-state block before the early returns below.
  const [warmAppliedFor, setWarmAppliedFor] = useState<string | null>(null);

  // The PURE half of "turn a content payload into on-screen state": state
  // setters only — no refs, no stores, no logging — so it may run during
  // render. The warm-cache paint needs that: applied in an effect it lands
  // after the first paint, and the render guard (`contentTypeFor !==
  // selectedContentId` → skeleton) has already drawn a skeleton AND unmounted
  // the editor subtree for that frame — the very thing the warm path exists
  // to avoid. The side-effecting half lives in the load effect.
  const applyContentFacts = useCallback(
    (data: ContentResponse["data"]) => {
      setError(null);
      setNoteTitle(data.title);
      setContentParentId(data.parentId);
      setContentIsPublished(Boolean(data.isPublished));
      setContentType(data.contentType);
      setContentMimeType(data.file?.mimeType ?? null);
      // A file filled from a document template offers the Template Fields
      // rail (right sidebar) — the flag rides the payload's own metadata.
      useDocxFillStore
        .getState()
        .setFilled(
          data.id,
          Boolean(
            data.file &&
              readFillRecord((data.file as { storageMetadata?: unknown }).storageMetadata),
          ),
        );
      setContentExternalResourceType(data.external?.resourceType ?? null);
      // Stamp WHICH item these type facts describe: the render guard exists
      // because viewers were drawing a new id using the previous item's type
      // facts. These come from the payload FOR THIS id, so it is satisfied
      // honestly.
      setContentTypeFor(selectedContentId);
      setContentCustomIcon(data.customIcon ?? null);
      setContentIconColor(data.iconColor ?? null);
      setOwnedByNote(data.ownedByNote ?? null);
      const charterNote = isCharterNote({
        contentType: data.contentType,
        note: data.note?.metadata,
      });
      setPayloadSaysCharter(charterNote);
      // Any note keeps a view of what it holds in its own FolderPayload
      // (#327 for charters; every note since 2026-12-02).
      setNoteContentsView(data.contentType === "note" ? data.folder ?? null : null);
      setPayloadHeldCount(data.heldCount ?? 0);
      setPromotedFromRow(
        data.promotedFromRow
          ? { ...data.promotedFromRow, role: data.role ?? "primary" }
          : null
      );
      switch (data.contentType) {
        case "folder":
          setContentData(data.folder);
          break;
        case "external":
          setContentData(data.external);
          break;
        case "chat":
          setContentData(data.chat);
          break;
        case "visualization":
          setContentData(data.visualization);
          break;
        case "data":
          setContentData(data.data);
          break;
        case "hope":
          setContentData(data.hope);
          break;
        case "workflow":
          setContentData(data.workflow);
          break;
        case "code":
          setContentData(data.code ? { ...data.code, enclosingDemo: data.enclosingDemo ?? null } : null);
          break;
        case "html":
          setContentData(data.html ? { ...data.html, enclosingDemo: data.enclosingDemo ?? null } : null);
          break;
        default:
          setContentData(null);
      }
      setNoteContent(parseNotePayload(data).json);
    },
    [selectedContentId]
  );
  const [refreshTrigger, setRefreshTrigger] = useState(0); // Used to force refetch
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState("");
  const [shareEmails, setShareEmails] = useState<string[]>([]);
  const [shareAccessLevel, setShareAccessLevel] = useState<"view" | "edit">("view");
  const [shareGrants, setShareGrants] = useState<ShareGrant[]>([]);
  const [isShareGrantsLoading, setIsShareGrantsLoading] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const refreshPageTemplates = usePageTemplateStore((state) => state.fetchTemplates);
  const collaborationEnabled = process.env.NEXT_PUBLIC_COLLABORATION_ENABLED === "true";
  const visualizationEngine = contentType === "visualization" ? (contentData?.engine as string | null | undefined) ?? null : null;

  // Row-page chrome (plan Phase 5/6a): provenance banner + Properties
  // strip. Defined once, rendered in BOTH content branches — a promoted
  // row's page is a note, but files/etc. can in principle be promoted
  // targets too.
  const promotedRowBanner = promotedFromRow ? (
    <>
      <div className="flex items-center gap-2 border-b border-border/60 bg-wash-1 px-4 py-1.5 text-xs text-ink-muted">
        <span>Row of</span>
        <button
          type="button"
          onClick={() =>
            setSelectedContentId(promotedFromRow.tableId, {
              contentType: "data",
              title: promotedFromRow.tableTitle,
            })
          }
          className="font-medium text-ink hover:underline"
        >
          {promotedFromRow.tableTitle}
        </button>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          onClick={() =>
            setSelectedContentId(promotedFromRow.tableId, {
              contentType: "data",
              title: promotedFromRow.tableTitle,
            })
          }
          className="hover:underline"
        >
          Open in table
        </button>
        {promotedFromRow.role === "referenced" && (
          <>
            <span aria-hidden="true">·</span>
            {/* Graduation from the page itself (plan Phase 5 "Add to
                tree" trigger): one-way referenced→primary, same as every
                other trigger. */}
            <button
              type="button"
              onClick={async () => {
                const res = await tracedFetch(
                  `/api/content/data/${promotedFromRow.tableId}/promote`,
                  {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      rowId: promotedFromRow.rowId,
                      role: "primary",
                    }),
                  }
                );
                const json = await res.json();
                if (res.ok && json?.success) {
                  window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
                  setPromotedFromRow({ ...promotedFromRow, role: "primary" });
                }
              }}
              className="hover:underline"
            >
              Add to file tree
            </button>
          </>
        )}
      </div>
    </>
  ) : null;

  // Two mounts, one live slot: the strip renders only where its persisted
  // per-database position says (Reference Drawer precedent — the arrow in
  // the strip flips it above/below the note).
  const propsStripAbove = promotedFromRow ? (
    <DataRowPropertyHeader
      tableId={promotedFromRow.tableId}
      rowId={promotedFromRow.rowId}
      slot="above"
    />
  ) : null;
  const propsStripBelow = promotedFromRow ? (
    <DataRowPropertyHeader
      tableId={promotedFromRow.tableId}
      rowId={promotedFromRow.rowId}
      slot="below"
    />
  ) : null;
  const collaborationCapability = useMemo(
    () => (collaborationEnabled ? getContentCollaborationCapability(contentType) : null),
    [collaborationEnabled, contentType]
  );
  const collaborationDescriptor = useMemo(
    () => ({
      surfaceKind: "workspace-pane" as const,
      workspaceId: "content-workspace",
      paneId,
      tabId: activeTabId,
      viewInstanceId: `${paneId}:${activeTabId ?? selectedContentId ?? "empty"}`,
      requiresEditableField:
        contentType === "note" ? "default" :
        contentType === "visualization" ? "primary" :
        null,
      requiresLiveTransport: false,
    }),
    [activeTabId, contentType, paneId, selectedContentId]
  );
  const collaborationRuntime = useCollaborationRuntime({
    contentId:
      collaborationEnabled &&
      (contentType === "note" || contentType === "visualization") &&
      (contentType !== "note" || !!noteContent) &&
      // Path A: a visualization owned by a note is read-only here — the live
      // canonical state lives in the owning note's ydoc. Skip the runtime.
      !(contentType === "visualization" && ownedByNote) &&
      !!selectedContentId
        ? selectedContentId
        : null,
    capability: collaborationCapability,
    descriptor: collaborationDescriptor,
    initialContent: contentType === "note" ? noteContent : null,
  });

  // Whether this pane is currently bound to a live collaborative document,
  // held in a ref so the fetch effect can consult it without taking the
  // runtime object as a reactive dependency (its identity changes often).
  //
  // "Collaborative" here means the editor is bound to a Y.Doc — both
  // `canonical` and `localFallback` are, and only `plainFallback` is reading
  // the REST payload. Re-applying REST content over a Y.Doc-bound editor is
  // the rival-document mistake CONTENT-LOAD-CASCADE §9.4 warns about.
  const isCollaborativeRef = useRef(false);
  isCollaborativeRef.current = Boolean(
    collaborationRuntime &&
      collaborationRuntime.state.availabilityState !== "plainFallback"
  );

  // AbortController for in-flight save requests. When the user navigates to
  // a different document, we abort any pending fetch to prevent Doc A's content
  // from being written to Doc B's API endpoint.


  // Optimistic-concurrency baseline (spec: write persistence). The bodyHash
  // the server returned the last time we loaded/saved this doc. Echoed as the
  // `If-Match` header on PATCH so a stale tab (the doc changed elsewhere since
  // we loaded it) gets a 409 instead of silently overwriting newer content.
  // Only the plain/REST save path uses this — collaboration docs persist via
  // Hocuspocus and never reach handleSave's network call.

  const setConflict = useSaveConflictStore((s) => s.setConflict);
  const clearConflict = useSaveConflictStore((s) => s.clearConflict);
  const activeConflict = useSaveConflictStore((s) =>
    selectedContentId ? s.conflicts[selectedContentId] ?? null : null
  );

  // SSR initial-content gate: when the page server-rendered with a
  // pre-fetched ContentDetailResponse matching the current selection, we
  // hydrate from it once instead of fetching. Re-selection or refresh
  // afterwards goes through the normal fetch path so writes are observed.
  const consumedInitialContentRef = useRef(false);

  // NOTE (spec §3.6 — never cancel a write): we deliberately do NOT abort
  // in-flight saves on navigation/unmount. The write must complete; the
  // post-await guard in handleSave skips the stale UI commit if the pane has
  // since moved to a different document. The AbortController is retained only
  // for debounce coalescing (a newer save of the same doc supersedes an older
  // one), not for cancelling on navigation.

  // Fetch note content when selection changes
  // Also re-fetch when content is updated (e.g., renamed in file tree)
  useEffect(() => {
    if (!selectedContentId) {
      setNoteContent(null);
      setNoteTitle("");
      setContentType(null);
      setContentParentId(null);
      setContentIsPublished(false);
      setContentData(null);
      setContentCustomIcon(null);
      setContentIconColor(null);
      setOwnedByNote(null);
      return;
    }

    if (selectedContentId.startsWith("person:")) {
      setIsLoading(false);
      setError(null);
      setNoteContent(null);
      setContentParentId(null);
      setContentData(null);
      setContentCustomIcon(null);
      setContentIconColor(null);
      setContentType("person-profile");
      setContentTypeFor(selectedContentId);
      setOwnedByNote(null);
      return;
    }

    // DM conversation opened as a content tab (dm:<threadId>). Synthetic id,
    // no ContentNode fetch — DmThreadTab drives its own data from dm-store.
    if (selectedContentId.startsWith("dm:")) {
      setIsLoading(false);
      setError(null);
      setNoteContent(null);
      setContentParentId(null);
      setContentData(null);
      setContentCustomIcon(null);
      setContentIconColor(null);
      setContentType("dm-thread");
      setContentTypeFor(selectedContentId);
      setOwnedByNote(null);
      return;
    }

    // Extension-owned synthetic ids (e.g. reader:library) — no ContentNode
    // fetch; the owning extension's content viewer drives its own data.
    const virtualContentType = resolveExtensionVirtualContentType(selectedContentId);
    if (virtualContentType) {
      setIsLoading(false);
      setError(null);
      setNoteContent(null);
      setContentParentId(null);
      setContentData(null);
      setContentMimeType(null);
      setContentExternalResourceType(null);
      setContentCustomIcon(null);
      setContentIconColor(null);
      setContentType(virtualContentType);
      setContentTypeFor(selectedContentId);
      setOwnedByNote(null);
      return;
    }

    // If this is a temporary ID (being created), show loading and clear contentType.
    // Without clearing contentType, the previous FolderViewer stays mounted with
    // the temp ID as its folderId, causing ListView to fetch a non-existent parentId.
    if (isTempContentId(selectedContentId)) {
      setIsLoading(true);
      setError(null);
      setNoteContent(null);
      setNoteTitle("");
      setContentType(null);
      setContentTypeFor(selectedContentId);
      setContentData(null);
      setOwnedByNote(null);
      // A successful create swaps this placeholder for the real id (this
      // effect then re-runs and the timer is cleared). If that never happens
      // — the request hung, or a swap missed this tab — stop showing a
      // skeleton that can never resolve, and say so, with a way out.
      const giveUp = window.setTimeout(() => {
        setIsLoading(false);
        setError(TEMP_CONTENT_LOST_MESSAGE);
      }, TEMP_CONTENT_WAIT_MS);
      return () => window.clearTimeout(giveUp);
    }

    // Stale-commit guard (spec §3.7): a fast tab-switch can let this run's
    // fetch resolve after the pane has moved to a different document. The
    // cleanup sets `cancelled`, and every post-await commit checks it, so we
    // never paint Doc A's content (or loading/error state) into a pane now
    // showing Doc B. Reads are safe to drop — unlike writes — so this guards
    // the commit, not the fetch.
    let cancelled = false;
    // Saves of this note that start after this point make this load's
    // version stamp stale (note-save-coordinator `noteLoaded`).
    const loadGeneration = noteSaveGeneration(selectedContentId);

    // The side-effecting half of applying a payload: refs, stores, logging,
    // the stashed-draft check. Paired with applyContentFacts (component scope,
    // pure); the network path runs both, the warm path runs only this when
    // render already applied the facts.
    const applyContentSideEffects = (
      data: ContentResponse["data"],
      source: "network" | "cached" = "network"
    ) => {
      // The optimistic-concurrency stamp for the plain/REST save path lives
      // per NOTE in the save coordinator, shared by every pane and window
      // showing it. A fresh load updates it unless one of our saves started
      // since this load was requested; a cache paint only seeds an unknown
      // note. (SSR fast-path results have no note.bodyHash; the first real
      // save then proceeds without an X-Body-Hash.)
      const loadedHash = data.note?.bodyHash ?? null;
      if (!isPageTemplateTab) {
        if (source === "cached") noteCached(selectedContentId, loadedHash);
        else noteLoaded(selectedContentId, loadedHash, loadGeneration);
      }

      // Provide creation/updated dates to inline-timestamp nodes
      setDocumentDates(
        data.createdAt ? new Date(data.createdAt).toISOString().slice(0, 10) : "",
        data.updatedAt ? new Date(data.updatedAt).toISOString().slice(0, 10) : ""
      );
      updateContentTab(selectedContentId, {
        title: data.title,
        contentType: data.contentType,
        isTemporary: false,
      });

      const parsed = parseNotePayload(data);
      if (parsed.problem === "invalid_structure") {
        clientLogger.warn({
          layer: "editor",
          event: "tiptap_load:invalid_structure",
          summary: "invalid TipTap JSON, using empty document",
          attrs: { content_id: selectedContentId },
        });
      } else if (parsed.problem === "parse_failed") {
        clientLogger.error({
          layer: "editor",
          event: "tiptap_load:parse_failed",
          summary: "failed to parse TipTap JSON, using empty document",
          attrs: { content_id: selectedContentId },
        });
      } else if (parsed.rewrittenCount > 0 && process.env.NODE_ENV === "development") {
        clientLogger.warn({
          layer: "editor",
          event: "tiptap_load:rewrote_unsupported",
          summary: "rewrote unsupported TipTap content while loading note",
          attrs: { content_id: selectedContentId, rewritten_count: parsed.rewrittenCount },
        });
      }
      setOutline(selectedContentId, extractOutline(parsed.json));

      if (!cancelled && !isPageTemplateTab) {
        const draft = loadConflictDraft(selectedContentId);
        const draftBaseHash = noteBodyHash(selectedContentId) ?? loadedHash;
        if (draft && draftBaseHash) {
          const serverJson = (data.note?.tiptapJson ?? null) as JSONContent | null;
          if (serverJson && sameProjectedText(draft, serverJson)) {
            const structuralOnly = !sameCanonicalJson(draft, serverJson);
            clearConflictDraft(selectedContentId);
            clientLogger.info({
              layer: "ui",
              event: "save_conflict:stale_draft_cleared",
              summary: structuralOnly
                ? "stashed conflict draft read the same as the server copy (structural difference only); cleared without raising"
                : "stashed conflict draft matched the server copy; cleared without raising",
              attrs: {
                content_id: selectedContentId,
                structural_only: structuralOnly,
              },
            });
          } else {
            setConflict({
              contentId: selectedContentId,
              mine: draft,
              theirHash: draftBaseHash,
            });
            setNoteContent(draft);
            setOutline(selectedContentId, extractOutline(draft));
          }
        }
      }
    };

    // Everything that turns a payload into on-screen state — the network
    // path's single entry point, so it and the warm path paint through the
    // same cascade.
    const applyContentData = (data: ContentResponse["data"]) => {
      applyContentFacts(data);
      applyContentSideEffects(data);
    };

    const warm = isPageTemplateTab
      ? undefined
      : readTabPayload<ContentResponse["data"]>(selectedContentId);
    if (warm) {
      // Render already painted the facts for this id (the derived-state block
      // below the hooks); doing it again here would hand the editor a NEW
      // noteContent object for the same document and reset the caret.
      if (
        effectAppliesWarmFacts({ selectedId: selectedContentId, warmAppliedFor })
      ) {
        applyContentFacts(warm.data);
      }
      applyContentSideEffects(warm.data, "cached");
    }

    const fetchNote = async () => {
      if (!warm) setIsLoading(true);
      setError(null);

      try {
        if (isPageTemplateTab) {
          const response = await tracedFetch(
            `/api/content/page-templates/${selectedContentId}`,
            {
              credentials: "include",
            }
          );

          if (response.status === 404) {
            clientLogger.warn({
              layer: "ui",
              event: "page_template_selection:stale_cleared",
              summary: "page template not found (404), closing stale tab",
              attrs: { content_id: selectedContentId },
            });
            toast.error("Page template not found. It may have been deleted.");
            closeContentTabs([selectedContentId]);
            return;
          }

          const result = (await response.json()) as PageTemplateResponse;

          if (!response.ok) {
            throw new Error(result.error || "Failed to fetch page template");
          }

          if (cancelled) return;

          setNoteTitle(result.title);
          setContentParentId(null);
          setContentIsPublished(false);
          setContentType("page-template");
          setContentTypeFor(selectedContentId);
          setContentCustomIcon(result.customIcon ?? null);
          setContentIconColor(result.iconColor ?? null);
          setOwnedByNote(null);
          setContentData({
            categoryId: result.categoryId,
            categoryName: result.categoryName,
            userId: result.userId,
            isSystem: result.isSystem,
            defaultTitle: result.defaultTitle,
            usageCount: result.usageCount,
          });
          setDocumentDates(
            result.createdAt
              ? new Date(result.createdAt).toISOString().slice(0, 10)
              : "",
            result.updatedAt
              ? new Date(result.updatedAt).toISOString().slice(0, 10)
              : ""
          );
          updateContentTab(selectedContentId, {
            title: result.title,
            contentType: "page-template",
            isTemporary: false,
          });

          const rawContent =
            typeof result.tiptapJson === "string"
              ? JSON.parse(result.tiptapJson)
              : result.tiptapJson;
          const validContent =
            rawContent &&
            typeof rawContent === "object" &&
            "type" in (rawContent as object)
              ? (rawContent as JSONContent)
              : ({
                  type: "doc",
                  content: [{ type: "paragraph" }],
                } as JSONContent);
          const sanitized = sanitizeTipTapJsonWithExtensions(
            validContent,
            getViewerExtensions()
          );
          setNoteContent(sanitized.json);
          setOutline(selectedContentId, extractOutline(sanitized.json));
          return;
        }

        // SSR fast path: if the page server-rendered with pre-fetched
        // content matching the current selection, synthesize the result
        // from initialContent and skip the network call. Downstream
        // setX cascade is identical, so no behavior diverges by source.
        let result: ContentResponse;
        if (
          initialContent &&
          initialContent.id === selectedContentId &&
          !consumedInitialContentRef.current &&
          !isPageTemplateTab
        ) {
          consumedInitialContentRef.current = true;
          result = {
            success: true,
            data: initialContent as unknown as ContentResponse["data"],
          };
        } else {
          const response = await tracedFetch(contentDetailUrl(selectedContentId), {
            credentials: "include",
          });

          if (response.status === 404) {
            clientLogger.warn({
              layer: "ui",
              event: "content_selection:stale_cleared",
              summary: "content not found (404), clearing stale selection",
              attrs: { content_id: selectedContentId },
            });
            toast.error("Note not found. It may have been deleted.");
            closeContentTabs([selectedContentId]);
            return;
          }

          // Not this account's note — typically a tab remembered from another
          // account in this browser, or a link to someone else's private note.
          // Same recovery as a 404: close the tab instead of an error screen.
          if (response.status === 403) {
            clientLogger.warn({
              layer: "ui",
              event: "content_selection:forbidden_cleared",
              summary: "no access to content (403), closing the tab",
              attrs: { content_id: selectedContentId },
            });
            toast.error("You don't have access to that note.");
            closeContentTabs([selectedContentId]);
            return;
          }

          result = await response.json();

          if (!response.ok || !result.success) {
            const errorMsg = result.error?.message || "Failed to fetch note";
            clientLogger.error({
              layer: "fetch",
              event: "content_fetch:failed",
              summary: errorMsg,
              attrs: { content_id: selectedContentId, status: response.status },
            });
            throw new Error(errorMsg);
          }
        }

        if (cancelled) return;

        // Feed the MRU cache regardless of which path painted — the next
        // switch back to this tab is the one that benefits.
        cacheTabPayload(selectedContentId, result.data, {
          bodyHash: result.data.note?.bodyHash ?? null,
          updatedAt: result.data.updatedAt ?? null,
        });

        if (warm) {
          // Revalidation: the reader is ALREADY looking at the cached copy.
          // Overwriting it is a real risk (see shouldApplyRevalidation), so
          // the policy decides — the default is to leave the screen alone.
          const freshBodyHash = result.data.note?.bodyHash ?? null;
          // Read imperatively: pulling these in as reactive values would add
          // them to this effect's dep array, and a dirty-flag flip would
          // re-run the whole fetch cascade mid-edit.
          const stats = useEditorStatsStore.getState();
          const editorIsDirty = stats.hasUnsavedChanges || stats.isSaving;

          const apply = shouldApplyRevalidation({
            cachedBodyHash: warm.bodyHash,
            freshBodyHash,
            cachedUpdatedAt: warm.updatedAt,
            freshUpdatedAt: result.data.updatedAt ?? null,
            editorIsDirty,
            isCollaborative: isCollaborativeRef.current,
          });
          if (!apply) {
            // NOTE: we deliberately do NOT advance the note's save stamp here. It is
            // tempting — a fresh hash would stop the next save from 409-ing.
            // But the screen still shows the CACHED copy, so adopting the
            // server's newer hash would let that stale copy overwrite the
            // change we just declined to display, silently.

            // THE 50-300ms WINDOW. We painted from cache, the reader started
            // typing before this revalidation landed, and the server's copy
            // has genuinely moved. Their keystrokes are real and exist nowhere
            // else, so we must not apply — but leaving it there means they
            // keep writing onto a base that is already superseded, and only
            // discover it when the autosave 409s a couple of seconds later.
            //
            // We already know, right now, what that save will find. So raise
            // the conflict immediately instead of waiting to be told: same
            // resolver, same three exits (Keep mine / Take theirs / Compare),
            // nothing overwritten, just surfaced at the moment it became true
            // rather than at the moment it became unavoidable.
            const serverMoved =
              freshBodyHash !== null &&
              warm.bodyHash !== null &&
              freshBodyHash !== warm.bodyHash;

            if (serverMoved && editorIsDirty && !isCollaborativeRef.current) {
              const live = useEditorInstanceStore
                .getState()
                .getEditor(selectedContentId)
                ?.getJSON();
              // Read the store directly rather than the reactive selector —
              // same dep-array reason as above. Never stack a second conflict
              // on top of one already showing.
              const alreadyConflicted =
                useSaveConflictStore.getState().conflicts[selectedContentId];
              if (live && !alreadyConflicted) {
                stashConflictDraft(selectedContentId, live);
                setConflict({
                  contentId: selectedContentId,
                  mine: live,
                  theirHash: freshBodyHash,
                });
                clientLogger.info({
                  layer: "ui",
                  event: "save_conflict:raised_from_revalidation",
                  summary:
                    "warm-painted copy diverged from server while the reader was editing; conflict raised before the save could 409",
                  attrs: { content_id: selectedContentId },
                });
              }
            }
            return;
          }
        }

        applyContentData(result.data);
      } catch (err) {
        if (cancelled) return;
        clientLogger.error({
          layer: "fetch",
          event: "content_fetch:caught",
          summary: "failed to fetch note",
          attrs: { content_id: selectedContentId },
          error: err,
        });
        setError(err instanceof Error ? err.message : "Failed to load note");
      } finally {
        // Don't flip the loading flag for a run the pane has navigated away
        // from — the newer run owns it now.
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchNote();

    return () => {
      cancelled = true;
    };
  }, [
    selectedContentId,
    refreshTrigger,
    closeContentTabs,
    isPageTemplateTab,
    setOutline,
    applyContentFacts,
    warmAppliedFor,
    updateContentTab,
    initialContent,
    setConflict,
  ]);

  useEffect(() => {
    if (!isActivePane || selectedContentId) return;
    resetStats();
    setSelectedContentType(null);
  }, [isActivePane, resetStats, selectedContentId, setSelectedContentType]);

  useEffect(() => {
    if (!isActivePane) return;
    setSelectedContentType(contentType);
  }, [contentType, isActivePane, setSelectedContentType]);

  // Listen for content updates (e.g., when renamed in file tree)
  useEffect(() => {
    type ContentUpdateDetail = { contentId: string; updates: Record<string, unknown> & { title?: string } };
    const handleContentUpdate = (event: Event) => {
      const { contentId, updates } = (event as CustomEvent<ContentUpdateDetail>).detail;

      // If the updated content is the currently selected one, refresh it
        if (contentId === selectedContentId) {
          // If only title changed, update it directly (faster than refetch)
          if (updates.title && Object.keys(updates).length === 1) {
            setNoteTitle(updates.title);
            updateContentTab(contentId, { title: updates.title });
          } else {
            // Other changes, trigger full refetch. Drop the cached payload
            // first — a forced refresh must not warm-paint the copy it is
            // refreshing away from.
            invalidateTabPayload(contentId);
            setRefreshTrigger(prev => prev + 1);
        }
      }
    };

    window.addEventListener('content-updated', handleContentUpdate);
    return () => {
      window.removeEventListener('content-updated', handleContentUpdate);
    };
  }, [selectedContentId, updateContentTab]);

  // Targeted notes-only refresh — fired by `use-conversation-engine`'s
  // onFinish when the AI's update_note tool writes new note content.
  // Why a separate path from `content-updated`: that listener triggers
  // `refreshTrigger++`, which re-runs `fetchNote`, which resets loading
  // state, re-extracts the outline, syncs the tab title, and reloads
  // ALL content. The user only sees the note panel change, but every
  // surface flickers. This handler does the minimum work — a small GET
  // on the content endpoint, then a single `setNoteContent` — so only
  // the editor's content updates. Pane scoping is automatic because the
  // listener gates on `selectedContentId === detail.contentId`; in a
  // multi-pane layout, every pane that has this content open reacts
  // (including non-focused panes — the user expects them to stay in
  // sync even when they're not the active one).
  useEffect(() => {
    const handler = async (event: Event) => {
      const detail = (event as CustomEvent<{ contentId: string }>).detail;
      if (!detail?.contentId) return;
      if (detail.contentId !== selectedContentId) return;
      try {
        const res = await fetch(
          `/api/content/content/${encodeURIComponent(detail.contentId)}`,
          { credentials: "include" },
        );
        if (!res.ok) return;
        // ContentDetailResponse exposes the NotePayload as `data.note`
        // (not `data.notePayload`). Read site has to match the route's
        // formatter at app/api/content/content/[id]/route.ts:397.
        const body = (await res.json()) as {
          data?: {
            note?: { tiptapJson?: JSONContent };
          };
        };
        const json = body?.data?.note?.tiptapJson;
        if (json) {
          setNoteContent(json);
        }
      } catch {
        /* silent — user can always trigger a full refresh manually */
      }
    };
    window.addEventListener("dg:notes-refresh", handler);
    return () => {
      window.removeEventListener("dg:notes-refresh", handler);
    };
  }, [selectedContentId]);

  // Stats change handler
  const handleStatsChange = useCallback(
    (stats: EditorStats) => {
      if (!isActivePane) return;
      setStats({
        wordCount: stats.words,
        characterCount: stats.characters,
      });
    },
    [isActivePane, setStats]
  );

  // Outline change handler
  const handleOutlineChange = useCallback(
    (outline: OutlineHeading[]) => {
      if (!selectedContentId) return;
      setOutline(selectedContentId, outline);
    },
    [selectedContentId, setOutline]
  );

  const handleCollaborationSyncChange = useCallback(
    (sync: {
      isSaving: boolean;
      hasUnsavedChanges: boolean;
      lastSaved?: Date;
    }) => {
      if (!isActivePane) return;
      setIsSaving(sync.isSaving);
      setHasUnsavedChanges(sync.hasUnsavedChanges);
      if (sync.lastSaved) {
        setLastSaved(sync.lastSaved);
      }
    },
    [isActivePane, setHasUnsavedChanges, setIsSaving, setLastSaved]
  );

  // Auto-save handler — hardened against cross-document race conditions.
  // The contentId is captured in the closure at creation time. Before making
  // the API call, we verify it still matches the currently-viewed document.
  // An AbortController cancels any in-flight fetch if the user navigates away.
  const handleSave = useCallback(
    async (content: JSONContent, meta?: SaveMeta) => {
      if (!selectedContentId) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setHasUnsavedChanges(true);
        return;
      }

      // GUARD: Only discard saves when this pane has navigated to a different
      // document. Another pane becoming focused should not cancel the save.
      //
      // Not on a FLUSH. A flush fires precisely because the pane navigated (or
      // the page is going away) with a save still pending, and the editor
      // bound it to the document the edit came from: this closure's
      // `selectedContentId` IS that document, and the PATCH URL below targets
      // it. Re-checking the active pane here would reject every flush and
      // restore the silent loss the flush exists to fix.
      const currentId = getPaneActiveContentId(useContentStore.getState(), paneId);
      if (!meta?.flush && currentId !== selectedContentId) {
        clientLogger.warn({
          layer: "ui",
          event: "save:cross_document_blocked",
          summary: "blocked cross-document save",
          attrs: { pane_id: paneId, target_id: selectedContentId, current_id: currentId ?? "none" },
        });
        return;
      }

      // Paused while a conflict awaits resolution — don't re-attempt the
      // overwrite that was already refused. Resolution actions (Keep mine /
      // Take theirs) clear the conflict before they re-save. Read live state
      // (not the closure) so a conflict raised after this callback was created
      // still pauses it.
      if (useSaveConflictStore.getState().getConflict(selectedContentId)) {
        // Refresh the stash so it holds the user's LATEST work, not a snapshot
        // frozen at the moment of the 409. The stash used to be written once,
        // there, and never again — so everything typed while the banner sat
        // unanswered was neither saved nor stashed, and vanished on the next
        // reload or tab close. It also meant "Keep mine" wrote a stale version.
        // Re-stashing on every refused save makes the draft track the editor.
        const openConflict = useSaveConflictStore
          .getState()
          .getConflict(selectedContentId);
        stashConflictDraft(selectedContentId, content);
        if (openConflict) {
          // `mine` is what "Keep mine" writes, so it has to move with the
          // editor too — otherwise resolving publishes the version frozen at
          // the 409 and silently drops everything typed since.
          useSaveConflictStore
            .getState()
            .setConflict({ ...openConflict, mine: content });
        }
        // Never let this be silent again: a paused save with no request and
        // no log is indistinguishable from "the app is broken".
        clientLogger.warn({
          layer: "ui",
          event: "save:paused_conflict",
          summary: "save paused — an unresolved conflict is open; draft re-stashed",
          attrs: { content_id: selectedContentId },
        });
        setHasUnsavedChanges(true);
        return;
      }

      // ONE save of a note at a time, per NOTE (lib/domain/content/note-save-
      // coordinator.ts): a save asked for while another is running waits
      // (newest wins) and leaves with the stamp that one brought back — even
      // if the note has since moved to another pane. A keepalive flush (the
      // page is going away) cannot wait and leaves at once.
      setHasUnsavedChanges(true);
      const sendSave = async (): Promise<void> => {
      // A 409 may have opened a conflict while this save waited its turn.
      const waitingConflict = useSaveConflictStore.getState().getConflict(selectedContentId);
      if (!isPageTemplateTab && waitingConflict) {
        stashConflictDraft(selectedContentId, content);
        useSaveConflictStore.getState().setConflict({ ...waitingConflict, mine: content });
        return;
      }

      setIsSaving(true);

      try {
        const response = await tracedFetch(
          isPageTemplateTab
            ? `/api/content/page-templates/${selectedContentId}`
            : `/api/content/content/${selectedContentId}`,
          {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            // Optimistic concurrency for the plain/REST save path: prove we're
            // updating the version we last loaded. Server returns 409 if the
            // doc changed elsewhere (stale tab / concurrent edit). Templates
            // don't carry a bodyHash, so skip there.
            //
            // CUSTOM header on purpose — do NOT use the standard `If-Match`.
            // Vercel's edge treats `If-Match` as an HTTP conditional precondition
            // and rejects it with a 412 *before the request reaches the function*
            // (our responses have no matching ETag), so the app's check never
            // runs. A non-conditional `X-Body-Hash` header passes through.
            ...(!isPageTemplateTab && noteBodyHash(selectedContentId)
              ? { "X-Body-Hash": noteBodyHash(selectedContentId)! }
              : {}),
          },
          // Forward user-intent metadata from the editor. The content
          // PATCH route uses `userInitiated` to bypass the shrink-refusal
          // guard when there's been a recent user gesture, allowing
          // legitimate "select all + delete" flows while still refusing
          // bug-class auto-saves (editor mount race with no input).
          // `secondsSinceInput` is telemetry only — surfaces in trace
          // span attrs so we can tune the recency window with real data.
          // A solo editor's Y state rides along (SaveMeta.collaborationUpdate);
          // templates have no collaborative copy.
          body: noteSaveBody(
            content,
            isPageTemplateTab && meta ? { ...meta, collaborationUpdate: undefined } : meta,
          ),
          // keepalive lets the request outlive a page that is unloading; an
          // abort signal would be moot there, so it is omitted for that case.
          ...(meta?.keepalive ? { keepalive: true } : {}),
          }
        );

        const result = await response.json();

        // Concurrent-change conflict (409): the doc changed elsewhere since we
        // loaded it. Do NOT overwrite — stash the user's edits and raise a
        // conflict for explicit resolution (Keep mine / Take theirs).
        if (
          !isPageTemplateTab &&
          response.status === 409 &&
          result?.meta?.reason === "if_match"
        ) {
          // The conflict belongs to the NOTE (the store and the stash are
          // keyed by it), so it is raised even when this pane has moved on —
          // the banner shows wherever the note is open next. Before, a 409
          // after a pane move was dropped: not saved, not stashed, no banner.
          stashConflictDraft(selectedContentId, content);
          setConflict({
            contentId: selectedContentId,
            mine: content,
            theirHash: result.meta.currentBodyHash ?? noteBodyHash(selectedContentId) ?? "",
          });
          setHasUnsavedChanges(true);
          clientLogger.warn({
            layer: "ui",
            event: "save:conflict_detected",
            summary: "save refused — document changed elsewhere (409)",
            attrs: { content_id: selectedContentId },
          });
          return;
        }

        if (isPageTemplateTab) {
          if (!response.ok) {
            throw new Error(result.error || "Failed to save page template");
          }
        } else if (!response.ok || !result.success) {
          throw new Error(result.error?.message || "Failed to save note");
        }

        // Note-scoped facts FIRST — they hold whichever pane shows the note
        // now. The stamp used to be advanced only after the pane guard below,
        // so a save that finished after a pane move left it stale and the
        // next save of the note drew a 409 against this very write.
        if (!isPageTemplateTab) {
          noteSaved(selectedContentId, result.data?.note?.bodyHash);
          clearConflictDraft(selectedContentId);
        }
        // The MRU cache still holds the PRE-save payload. Left there, a switch
        // away and back would warm-paint the old body over freshly saved work
        // — which reads as lost writing even though the server has it. Drop
        // the entry so the next visit re-fetches.
        invalidateTabPayload(selectedContentId);

        // Final guard: verify we're still on the same document before
        // updating parent state. This catches the edge case where the user
        // navigated during the network round-trip.
        const postSaveId = getPaneActiveContentId(useContentStore.getState(), paneId);
        if (postSaveId !== selectedContentId) {
          clientLogger.warn({
            layer: "ui",
            event: "save:pane_navigated_mid_save",
            summary: "pane navigated during save, skipping state update",
            attrs: { pane_id: paneId, target_id: selectedContentId },
          });
          return;
        }

        setLastSaved(new Date());
        // Keep parent state in sync so re-mounts (e.g., ExpandableEditor
        // collapse/reopen) receive the latest persisted content
        setNoteContent(content);
      } catch (err: unknown) {
        // AbortError is expected when we cancel a save due to navigation —
        // not worth a log line, the navigation that triggered it is the signal.
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        if (
          (typeof navigator !== "undefined" && !navigator.onLine) ||
          message.includes("Can't reach database server") ||
          message.includes("Failed to fetch")
        ) {
          setHasUnsavedChanges(true);
          return;
        }
        clientLogger.error({
          layer: "fetch",
          event: "content_save:failed",
          summary: "failed to save note",
          attrs: { content_id: selectedContentId },
          error: err,
        });
        throw err; // Re-throw so editor knows save failed
      } finally {
        setIsSaving(false);
      }
      };
      return runNoteSave(selectedContentId, sendSave, { keepalive: meta?.keepalive });
    },
    [
      isPageTemplateTab,
      paneId,
      selectedContentId,
      setHasUnsavedChanges,
      setIsSaving,
      setLastSaved,
      setConflict,
    ]
  );

  // ── Save-conflict resolution (stale-tab overwrite mitigation) ───────────
  // Closing the tab or reloading with a conflict open discards whatever the
  // user typed since: the stash survives, but only the editor holds the live
  // document, and no save can leave while the conflict stands. The browser's
  // own confirmation is the last thing between that work and a click on the
  // close button. Modern browsers ignore custom text and show their own
  // wording, so returnValue is set purely to arm the prompt.
  // Keyed on the BOOLEAN, not the conflict object: re-stashing replaces that
  // object on every refused save, which would otherwise detach and re-attach
  // the listener every couple of seconds for no behavioural gain.
  const hasOpenConflict = Boolean(activeConflict);
  useEffect(() => {
    if (!hasOpenConflict) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasOpenConflict]);

  // Keep mine: re-save the user's edits, deliberately overwriting the newer
  // server copy. Advancing the baseline to the server's current hash makes the
  // forced PATCH's If-Match match, so it wins in one round-trip.
  const closeConflictDiff = useCallback(() => {
    setConflictDiff((prev) => ({ ...prev, open: false }));
  }, []);

  const handleConflictKeepMine = useCallback(() => {
    if (!activeConflict || !selectedContentId) return;
    noteAdoptServerVersion(selectedContentId, activeConflict.theirHash);
    const mine = activeConflict.mine;
    clearConflict(selectedContentId);
    clearConflictDraft(selectedContentId);
    closeConflictDiff();
    void handleSave(mine, { userInitiated: true });
  }, [activeConflict, selectedContentId, clearConflict, handleSave, closeConflictDiff]);

  // Take theirs: discard local edits and reload the latest server version.
  const handleConflictTakeTheirs = useCallback(() => {
    if (!selectedContentId) return;
    clearConflict(selectedContentId);
    clearConflictDraft(selectedContentId);
    closeConflictDiff();
    // "Take theirs" means specifically: go get the server's copy. A warm
    // repaint of our cached copy would be the exact opposite.
    invalidateTabPayload(selectedContentId);
    setRefreshTrigger((n) => n + 1);
  }, [selectedContentId, clearConflict, closeConflictDiff]);

  // Compare: fetch the server copy and open the diff. Opens FIRST with a
  // loading state rather than after the round trip, so the click is
  // acknowledged immediately and a slow fetch cannot look like a dead button.
  const handleConflictCompare = useCallback(async () => {
    if (!selectedContentId) return;
    setConflictDiff({
      open: true,
      theirs: null,
      theirsUpdatedAt: null,
      loading: true,
      error: null,
    });
    try {
      const res = await fetch(`/api/content/content/${selectedContentId}`, {
        credentials: "include",
      });
      const json = await res.json();
      const rawJson = json?.data?.note?.tiptapJson;
      if (!json?.success || !rawJson) {
        throw new Error(json?.error?.message ?? "no note body in the response");
      }
      const parsed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
      setConflictDiff({
        open: true,
        theirs: parsed as JSONContent,
        theirsUpdatedAt: json.data.note?.updatedAt ?? null,
        loading: false,
        error: null,
      });
    } catch (err) {
      setConflictDiff((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : "request failed",
      }));
    }
  }, [selectedContentId]);

  // ── Markdown source-view toggle (v3.2 T2) ───────────────────────────────
  // Enter: seed the textarea from the LIVE editor JSON. For a collab note the
  // Y.doc (reflected in the editor) can be ahead of the parent `noteContent`
  // state, so read the editor first and fall back to parent state.
  const enterSourceMode = useCallback(() => {
    const live =
      useEditorInstanceStore.getState().getEditor(selectedContentId)?.getJSON() ??
      noteContent;
    if (!live) return;
    try {
      setSourceDraft(tiptapToMarkdown(live));
      setSourceMode(true);
    } catch (err) {
      clientLogger.error({
        layer: "ui",
        event: "source_view:enter_failed",
        summary: "tiptap → markdown for source view failed",
        attrs: { content_id: selectedContentId ?? "none" },
        error: err,
      });
      toast.error("Couldn't render markdown source");
    }
  }, [noteContent, selectedContentId]);

  // Apply + exit: re-parse the draft via the T1-hardened converter and commit
  // through the collab-correct path.
  //
  // COLLAB SAFETY (R6): when the Y.doc is this note's authoritative store we
  // must NOT REST-PATCH NotePayload — that write is invisible to collaborators
  // and is overwritten on the next sync (the NotePayload↔Y.doc divergence the
  // owner told us to never reintroduce). Instead we push the parsed doc
  // through the live editor instance; y-prosemirror propagates it into the
  // Y.doc, which Hocuspocus persists. The collab gate mirrors the editor's own
  // `shouldUseCollaboration` (collaborationEnabled && contentId &&
  // collaborationRuntime, notes only) so this behaves like a normal edit at
  // that moment. `emitUpdate: false` avoids firing the editor's own autosave —
  // for plain notes we persist explicitly below.
  const applySourceMode = useCallback(async () => {
    const editor = useEditorInstanceStore.getState().getEditor(selectedContentId);

    // Conversion backup (owner, 2026-10-12): the lossless round trip is
    // trusted, not proven, so keep the document the re-parse is about to
    // replace BEFORE it lands. Best-effort — a failed backup never blocks
    // the user's edit; the server logs it.
    const beforeApply = editor?.getJSON() ?? noteContent;
    if (selectedContentId && beforeApply) {
      try {
        await fetch(`/api/content/content/${selectedContentId}/history`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: "source-view", tiptapJson: beforeApply }),
        });
      } catch {
        // best-effort by design
      }
    }

    const result = markdownToTiptapResult(sourceDraft);
    const collabAuthoritative =
      collaborationEnabled &&
      contentType === "note" &&
      Boolean(selectedContentId) &&
      Boolean(collaborationRuntime);

    if (collabAuthoritative) {
      if (!editor) {
        // Editor not ready — never REST-write a collab note. Keep the draft
        // and the source view open so the user can retry without losing work.
        toast.error("Editor still loading — try applying again in a moment");
        return;
      }
      editor.commands.setContent(result.json, { emitUpdate: false });
      setNoteContent(result.json);
    } else {
      // Plain/REST note: NotePayload is the persistence path. Reflect the edit
      // in the mounted editor too (a `content` prop change alone doesn't
      // re-apply to a live TipTap instance), then persist via the same REST
      // save path as autosave.
      editor?.commands.setContent(result.json, { emitUpdate: false });
      setNoteContent(result.json);
      await handleSave(result.json, { userInitiated: true });
    }

    if (result.degraded) {
      toast.warning(
        "Some markdown couldn't be parsed as rich text — saved as plain paragraphs.",
      );
    }
    setSourceMode(false);
  }, [
    sourceDraft,
    noteContent,
    collaborationEnabled,
    contentType,
    selectedContentId,
    collaborationRuntime,
    handleSave,
  ]);

  const toggleSourceMode = useCallback(() => {
    if (sourceMode) {
      void applySourceMode();
    } else {
      enterSourceMode();
    }
  }, [sourceMode, applySourceMode, enterSourceMode]);

  // Never strand a source draft across notes — applying a stale draft to a
  // freshly-navigated note would overwrite it. Return to rich text on nav.
  useEffect(() => {
    setSourceMode(false);
    setSourceDraft("");
  }, [selectedContentId]);

  // The link menu's `[[Title#` step lists spots inside a target: a
  // database's columns (core content), then the enabled extensions (the
  // reader: book highlights). Installed, never cleared — every pane installs
  // the same lister.
  useEffect(() => {
    setLinkAnchorLister(
      async (target, query) =>
        (await listDatabaseColumnAnchors(target, query)) ??
        (await listCommentAnchors(target, query)) ??
        listExtensionLinkAnchors(target, query)
    );
    setLinkAnchorSuggester(suggestExtensionLinkAnchors);
    setLinkTargetCreator(suggestExtensionLinkTargets);
  }, []);

  // Wiki-link click handler — resolves by stable id first, then by title.
  // Renaming a note used to orphan every inbound link (title-only lookup, and
  // a miss did nothing at all, which read as a dead click).
  const handleWikiLinkClick = useCallback(
    async (target: WikiLinkClickTarget) => {
      const { targetId, targetTitle, headingSlug, anchor, heal, markBroken } = target;

      // In-document heading link: same-document navigation, no lookup. The
      // scroll-to-heading listener expands any fold hiding the target. A
      // slug with no matching heading is left to the integrity decorations
      // (broken styling) — clicking it is a no-op, never destructive.
      if (headingSlug && !targetId) {
        window.dispatchEvent(
          new CustomEvent("scroll-to-heading", { detail: { slug: headingSlug } })
        );
        return;
      }

      // An extension's virtual content (a scripture collection): no node to
      // resolve — open its tab, and its viewer takes the anchor.
      const virtualContentType = targetId ? resolveExtensionVirtualContentType(targetId) : null;
      if (targetId && virtualContentType) {
        if (anchor) useContentAnchorStore.getState().request(targetId, anchor);
        setSelectedContentId(targetId, { title: targetTitle, contentType: virtualContentType, paneId });
        return;
      }

      // A link that carries an id opens AT ONCE, named by its own text: the
      // tab is on screen and the content loading before any lookup — the
      // resolve used to stand between the click and the tab (a full content
      // GET, then the open), which read as "did that do anything?". The
      // lookup still runs, for the one job only it can do: a stale id that
      // resolves by title heals the link and moves the tab to the real note.
      // A dead id with no title match is closed by the loader's own 404 path.
      const openedEarly = Boolean(targetId);
      if (targetId) {
        setSelectedContentId(targetId, { title: targetTitle, paneId });
      }

      const resolved = await resolveWikiLinkTarget({ targetId, targetTitle });

      if (openedEarly && resolved && targetId && resolved.id === targetId) {
        return; // already open; the loader fills in title and type
      }
      if (openedEarly && resolved && targetId && resolved.id !== targetId) {
        heal(resolved.id);
        if (anchor) useContentAnchorStore.getState().request(resolved.id, anchor);
        closeContentTabs([targetId]);
        setSelectedContentId(resolved.id, {
          title: resolved.title,
          contentType: resolved.contentType,
          paneId,
        });
        return;
      }
      if (openedEarly && !resolved) {
        markBroken(); // the loader's 404 already closed the tab and said so
        return;
      }

      if (!resolved) {
        clientLogger.warn({
          layer: "ui",
          event: "wiki_link_lookup:no_match",
          summary: "wiki-link target not found",
          attrs: { target_title: targetTitle, target_id: targetId ?? undefined },
        });
        markBroken();
        toast.error(`"${targetTitle}" not found`);
        return;
      }

      // Self-heal: the link resolved by title, so its id is missing or stale.
      // Stamp the resolved id into the node — the link upgrades itself on first
      // use and the next rename can't orphan it.
      if (resolved.needsHeal) {
        heal(resolved.id);
      }

      // Anchored link: the target's viewer takes this on open and jumps there
      // (lib/domain/content/link-anchor.ts).
      if (anchor) useContentAnchorStore.getState().request(resolved.id, anchor);

      setSelectedContentId(resolved.id, {
        title: resolved.title,
        contentType: resolved.contentType,
        paneId,
      });
    },
    [paneId, setSelectedContentId, closeContentTabs]
  );

  // Handle wiki-link "Open" context menu action.
  // "Open in Pane" is handled directly in editor-actions.tsx via the pane submenu.
  // No heal/markBroken here — the context menu has no handle on the node, so
  // this path resolves but doesn't write back.
  useEffect(() => {
    const handleOpen = (e: Event) => {
      const { targetId, targetTitle, headingSlug, anchor } = (
        e as CustomEvent<{
          targetId?: string | null;
          targetTitle: string;
          headingSlug?: string | null;
          anchor?: string | null;
        }>
      ).detail;
      void handleWikiLinkClick({
        targetId: targetId ?? null,
        targetTitle,
        headingSlug: headingSlug ?? null,
        anchor: anchor ?? null,
        heal: () => {},
        markBroken: () => {},
      });
    };

    window.addEventListener("open-wiki-link", handleOpen);
    return () => {
      window.removeEventListener("open-wiki-link", handleOpen);
    };
  }, [handleWikiLinkClick]);

  // Fetch notes for wiki-link autocomplete. Throws on failure — the
  // suggestion popup distinguishes "search unavailable" from "no matches",
  // so failures must not be flattened into an empty result.
  const fetchNotesForWikiLink = useCallback(
    async (query: string) => {
      let response: Response;
      let result: { success?: boolean; data?: { items?: unknown } };
      try {
        response = await tracedFetch(`/api/content/content?search=${encodeURIComponent(query)}`, {
          credentials: "include",
        });
        result = await response.json();
      } catch (err) {
        clientLogger.error({
          layer: "fetch",
          event: "wiki_link_autocomplete:caught",
          summary: "error fetching notes for autocomplete",
          attrs: { query },
          error: err,
        });
        throw err;
      }

      if (!response.ok || !result.success) {
        clientLogger.error({
          layer: "fetch",
          event: "wiki_link_autocomplete:failed",
          summary: "failed to fetch notes for wiki-link autocomplete",
          attrs: { query, status: response.status },
        });
        throw new Error(`Wiki-link search failed with status ${response.status}`);
      }

      type NoteItem = { id: string; title: string; slug: string; contentType: string };
      // EVERY navigable content type, not just notes and folders. The filter
      // used to be `note || folder`, which silently dropped databases from the
      // dropdown — typing a table's exact name returned "No matches found"
      // while the table sat in the tree beside it (owner report, 2026-09-16).
      // Nothing upstream was missing: the search route returns all types, so
      // this line was the whole gap.
      //
      // The denylist is deliberately short and holds only types that cannot be
      // a meaningful link DESTINATION — a template is a thing you instantiate
      // rather than reference, and a shortcut is already a pointer, so linking
      // one would add a second hop to the same place.
      const NON_LINKABLE = new Set(['template', 'shortcut']);
      const notes = ((result.data?.items as NoteItem[] | undefined) || [])
        .filter((item) => !NON_LINKABLE.has(item.contentType))
        .map((item) => ({
          id: item.id,
          title: item.title,
          slug: item.slug,
          contentType: item.contentType,
        }));

      // Un-promoted database rows (plan Phase 5): a second suggestion
      // source after notes, promoted to role "referenced" on selection.
      // Best-effort — a failure here must not take the note search with it.
      let rowItems: Array<{
        id: string;
        title: string;
        slug: string;
        row: { rowId: string; tableId: string; tableTitle: string };
      }> = [];
      if (query.trim()) {
        try {
          const rowRes = await tracedFetch(
            `/api/content/data/suggest?q=${encodeURIComponent(query)}`,
            { credentials: "include" }
          );
          const rowJson = await rowRes.json();
          if (rowRes.ok && rowJson?.success) {
            type RowItem = { rowId: string; tableId: string; tableTitle: string; title: string };
            rowItems = ((rowJson.data?.items as RowItem[] | undefined) || []).map(
              (item) => ({
                // Sentinel, never inserted: the suggestion command promotes
                // first and links the returned ContentNode id instead.
                id: `row:${item.rowId}`,
                title: item.title,
                slug: "",
                row: {
                  rowId: item.rowId,
                  tableId: item.tableId,
                  tableTitle: item.tableTitle,
                },
              })
            );
          }
        } catch {
          // Rows are a bonus source; the notes above still render.
        }
      }

      return [...notes, ...rowItems];
    },
    []
  );

  // Promote a row suggestion at role "referenced" — the incidental path
  // (plan Phase 5): linking a row from prose should not surface it in the
  // file tree the way the deliberate open-as-page action does.
  const promoteRowForWikiLink = useCallback(
    async (row: { rowId: string; tableId: string }) => {
      const response = await tracedFetch(
        `/api/content/data/${row.tableId}/promote`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rowId: row.rowId, role: "referenced" }),
        }
      );
      const result = await response.json();
      if (!response.ok || !result.success) {
        clientLogger.error({
          layer: "fetch",
          event: "wiki_link_row_promote:failed",
          summary: "failed to promote row for wiki-link",
          attrs: { rowId: row.rowId, status: response.status },
        });
        return null;
      }
      // The referenced node just appeared behind its database's reference
      // chip — the tree hears about it like any other creation.
      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      return { contentId: result.data.contentId as string };
    },
    []
  );

  // Fetch tags for tag autocomplete
  const fetchTags = useCallback(
    async (query: string) => {
      try {
        const response = await tracedFetch(`/api/content/tags?search=${encodeURIComponent(query)}`, {
          credentials: "include",
        });

        if (!response.ok) {
          clientLogger.error({
            layer: "fetch",
            event: "tag_autocomplete:failed",
            summary: "failed to fetch tags for autocomplete",
            attrs: { query, status: response.status },
          });
          return [];
        }

        const tags = await response.json();

        type TagItem = {
          id: string;
          name: string;
          slug: string;
          color: string | null;
          _count?: { contentTags?: number };
        };
        return (tags as TagItem[]).map((tag) => ({
          id: tag.id,
          name: tag.name,
          slug: tag.slug,
          color: tag.color,
          usageCount: tag._count?.contentTags || 0,
        }));
      } catch (err) {
        clientLogger.error({
          layer: "fetch",
          event: "tag_autocomplete:caught",
          summary: "error fetching tags",
          attrs: { query },
          error: err,
        });
        return [];
      }
    },
    []
  );

  const fetchPeopleMentions = useCallback(
    async (query: string) => {
      try {
        const params = new URLSearchParams();
        params.set("q", query);
        params.set("limit", "20");
        const response = await tracedFetch(`/api/people/search?${params.toString()}`, {
          credentials: "include",
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
          return [];
        }

        type PersonResult = {
          id: string;
          personId: string;
          label: string;
          slug: string;
          treeNodeKind: string;
          email?: string | null;
          phone?: string | null;
          avatarUrl?: string | null;
        };
        return ((result.data?.results as PersonResult[] | undefined) || [])
          .filter((item) => item.treeNodeKind === "person")
          .map((item) => ({
            id: item.id,
            personId: item.personId,
            label: item.label,
            slug: item.slug,
            email: item.email || null,
            phone: item.phone || null,
            avatarUrl: item.avatarUrl || null,
          }));
      } catch (error) {
        clientLogger.error({
          layer: "fetch",
          event: "people_mention_autocomplete:caught",
          summary: "error fetching people mentions",
          attrs: { query },
          error,
        });
        return [];
      }
    },
    []
  );

  const handlePersonMentionClick = useCallback(
    async (personId: string) => {
      try {
        const response = await tracedFetch(`/api/people/persons/${personId}`, {
          credentials: "include",
        });
        const result = await response.json();

        if (!response.ok || !result.success || !result.data) {
          throw new Error(result.error?.message || "Failed to load person");
        }

        const treePresence = result.data.treePresence;
        if (treePresence?.isVisibleInFileTree) {
          const treeState = useTreeStateStore.getState();
          treeState.expandMany([
            ...(treePresence.contentAncestorIds || []),
            ...(treePresence.peopleAncestorIds || []),
          ]);
          treeState.setSelectedIds([treePresence.selectedNodeId || `person:${personId}`]);
          setActiveView("files");
          window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
          return;
        }

        setActiveView("people");
        window.dispatchEvent(
          new CustomEvent("dg:people-focus", {
            detail: {
              personId,
              openProfile: true,
            },
          })
        );
      } catch (error) {
        clientLogger.error({
          layer: "ui",
          event: "person_mention_click:caught",
          summary: "error handling person mention click",
          attrs: { person_id: personId },
          error,
        });
        toast.error("Failed to open person", {
          description: error instanceof Error ? error.message : "Unknown error",
        });
      }
    },
    [setActiveView]
  );

  // Create a new tag
  const createTag = useCallback(
    async (tagName: string) => {
      try {
        const response = await tracedFetch('/api/content/tags', {
          method: 'POST',
          credentials: "include",
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: tagName }),
        });

        if (!response.ok) {
          throw new Error('Failed to create tag');
        }

        const newTag = await response.json();

        return {
          id: newTag.id,
          name: newTag.name,
          slug: newTag.slug,
          color: newTag.color,
          usageCount: 0,
        };
      } catch (err) {
        clientLogger.error({
          layer: "fetch",
          event: "tag_create:caught",
          summary: "error creating tag",
          attrs: { tag_name: tagName },
          error: err,
        });
        throw err;
      }
    },
    []
  );

  // Debug panel keyboard shortcut (Cmd+Shift+D)
  useEffect(() => {
    // Only in development mode
    if (process.env.NODE_ENV !== "development") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isMultiPane) {
        return;
      }

      // Cmd+Shift+D (Mac) or Ctrl+Shift+D (Windows/Linux)
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "D") {
        e.preventDefault();
        toggleDebugPanel();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMultiPane, toggleDebugPanel]);

  useEffect(() => {
    if (!isMultiPane || !isDebugPanelVisible) return;
    setDebugPanelVisible(false);
  }, [isDebugPanelVisible, isMultiPane, setDebugPanelVisible]);

  // ─── Tool Surface Handlers ───
  const handleExportMarkdown = useCallback(async () => {
    if (!selectedContentId) return;
    try {
      const response = await tracedFetch(`/api/content/export/${selectedContentId}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "markdown" }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        const code = errorData?.error?.code;
        if (code === "SETTINGS_NOT_FOUND") {
          toast.error("Configure export settings in Settings → Export first");
        } else {
          toast.error("Export failed");
        }
        return;
      }
      const blob = await response.blob();
      // A 200 with nothing in it is still a failed export — don't report
      // success for a file the user will never find.
      if (blob.size === 0) {
        toast.error("Export produced an empty file");
        return;
      }
      // The route names the file (databases come back as CSV whatever
      // format was asked for) — honor its Content-Disposition and only
      // fall back to the local guess.
      const disposition = response.headers.get("Content-Disposition");
      const serverName = disposition?.match(/filename="([^"]+)"/)?.[1];
      const isData = contentType === "data";
      triggerBlobDownload(
        blob,
        serverName ??
          `${noteTitle || (isData ? "database" : "export")}.${isData ? "csv" : "md"}`
      );
      toast.success(isData ? "Exported as CSV" : "Exported as Markdown");
    } catch {
      toast.error("Export failed");
    }
  }, [selectedContentId, noteTitle, contentType]);

  const handleCopyLink = useCallback(() => {
    const url = window.location.href;
    navigator.clipboard.writeText(url);
    toast.success("Link copied to clipboard");
  }, []);

  const handleImportMarkdown = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.json";
    input.multiple = true; // Allow .md + .meta.json together

    input.onchange = async (e) => {
      const files = (e.target as HTMLInputElement).files;
      if (!files || files.length === 0) return;

      const formData = new FormData();
      for (const file of Array.from(files)) {
        if (file.name.endsWith(".meta.json")) {
          formData.append("sidecar", file);
        } else {
          formData.append("file", file);
        }
      }

      // Use current selection as parentId if it's a folder
      if (contentType === "folder" && selectedContentId) {
        formData.append("parentId", selectedContentId);
      }

      try {
        const response = await tracedFetch("/api/content/import", {
          method: "POST",
          credentials: "include",
          body: formData,
        });
        const result = await response.json();

        if (result.success) {
          toast.success(`Imported "${result.data.title}"`);
          if (result.data.warnings?.length > 0) {
            toast.warning(`${result.data.warnings.length} import warnings`);
          }
          // Navigate to the imported note
          if (result.data.contentId) {
            setSelectedContentId(result.data.contentId, {
              title: result.data.title,
              contentType: "note",
              pin: true,
              paneId,
            });
            setSelectedContentType("note");
          }
        } else {
          toast.error(result.error?.message || "Import failed");
        }
      } catch {
        toast.error("Import failed");
      }
    };

    input.click();
  }, [contentType, paneId, selectedContentId, setSelectedContentId, setSelectedContentType]);

  // Export chat conversation as markdown transcript
  const handleExportChat = useCallback(() => {
    if (!contentData?.messages || contentData.messages.length === 0) {
      toast.error("No messages to export");
      return;
    }

    const lines: string[] = [`# ${noteTitle}`, ""];
    for (const msg of contentData.messages) {
      const role = msg.role === "user" ? "User" : "Assistant";
      lines.push(`### ${role}`, "", msg.content, "");
    }

    const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
    triggerBlobDownload(blob, `${noteTitle || "chat-export"}.md`);
    toast.success("Chat exported as Markdown");
  }, [contentData, noteTitle]);

  const handleSaveAsTemplate = useCallback(() => {
    setTemplateDialogOpen(true);
  }, []);

  const handleTitleEditStart = useCallback(() => {
    setTitleDraft(noteTitle);
    setIsTitleEditing(true);
    setTimeout(() => {
      titleInputRef.current?.select();
    }, 0);
  }, [noteTitle]);

  const handleTitleCommit = useCallback(async () => {
    setIsTitleEditing(false);
    const newTitle = titleDraft.trim();
    if (!newTitle || newTitle === noteTitle || !selectedContentId) return;

    // Optimistic update
    setNoteTitle(newTitle);
    updateContentTab(selectedContentId, { title: newTitle });

    try {
      const response = await tracedFetch(
        isPageTemplateTab
          ? `/api/content/page-templates/${selectedContentId}`
          : `/api/content/content/${selectedContentId}`,
        {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle }),
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || (!isPageTemplateTab && !result?.success)) {
        throw new Error(
          isPageTemplateTab
            ? result?.error || "Failed to rename template"
            : result?.error?.message || "Failed to rename"
        );
      }
      if (isPageTemplateTab) {
        await refreshPageTemplates();
      } else {
        window.dispatchEvent(
          new CustomEvent("content-updated", {
            detail: {
              contentId: selectedContentId,
              updates: { title: newTitle },
            },
          }),
        );
      }
    } catch {
      // Revert
      setNoteTitle(noteTitle);
      updateContentTab(selectedContentId, { title: noteTitle });
      toast.error("Failed to rename");
    }
  }, [
    isPageTemplateTab,
    noteTitle,
    refreshPageTemplates,
    selectedContentId,
    titleDraft,
    updateContentTab,
  ]);

  const fetchShareGrants = useCallback(async () => {
    if (!selectedContentId || selectedContentId.startsWith("person:")) {
      setShareGrants([]);
      return;
    }

    setIsShareGrantsLoading(true);
    try {
      const response = await tracedFetch(
        `/api/collaboration/grants?contentId=${encodeURIComponent(selectedContentId)}`,
        {
          method: "GET",
          credentials: "include",
        }
      );
      const result = (await response.json()) as ShareGrantsResponse;

      if (!response.ok || !result.success || !result.data) {
        throw new Error(result.error?.message || "Failed to load sharing access");
      }

      setShareGrants(result.data.grants);
      setContentIsPublished(Boolean(result.data.content.isPublished));
    } catch (error) {
      setShareGrants([]);
      toast.error(
        error instanceof Error ? error.message : "Failed to load sharing access"
      );
    } finally {
      setIsShareGrantsLoading(false);
    }
  }, [selectedContentId]);

  const handleShareOpen = useCallback(() => {
    if (!selectedContentId || selectedContentId.startsWith("person:")) {
      toast.error("Select content before sharing");
      return;
    }

    setShareDialogOpen(true);
  }, [selectedContentId]);

  useEffect(() => {
    if (!shareDialogOpen) return;
    void fetchShareGrants();
  }, [fetchShareGrants, shareDialogOpen]);

  const getPublicShareUrl = useCallback(() => {
    if (typeof window === "undefined" || !selectedContentId) return "";
    return `${window.location.origin}/share/${selectedContentId}`;
  }, [selectedContentId]);

  const copyPublicShareLink = useCallback(async () => {
    const url = getPublicShareUrl();
    if (!url) return;

    await navigator.clipboard.writeText(url);
    toast.success("Public share link copied");
  }, [getPublicShareUrl]);

  const addShareEmailEntries = useCallback((rawValue: string) => {
    const entries = rawValue
      .split(/[\s,;]+/)
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);

    if (entries.length === 0) return;
    const validEntries: string[] = [];
    for (const entry of entries) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry)) {
        toast.error(`${entry} is not a valid email address`);
      } else {
        validEntries.push(entry);
      }
    }

    if (validEntries.length === 0) {
      setShareEmail("");
      return;
    }

    setShareEmails((current) => {
      const existing = new Set(current);
      const next = [...current];
      for (const entry of validEntries) {
        if (!existing.has(entry)) {
          existing.add(entry);
          next.push(entry);
        }
      }
      return next;
    });
    setShareEmail("");
  }, []);

  const removeShareEmailEntry = useCallback((email: string) => {
    setShareEmails((current) => current.filter((entry) => entry !== email));
  }, []);

  const updatePublicShare = useCallback(
    async (nextPublished: boolean) => {
      if (!selectedContentId) return;

      setIsSharing(true);
      const previous = contentIsPublished;
      setContentIsPublished(nextPublished);

      try {
        const response = await tracedFetch(`/api/content/content/${selectedContentId}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isPublished: nextPublished }),
        });
        const result = await response.json().catch(() => null);

        if (!response.ok || !result?.success) {
          throw new Error(result?.error?.message || "Failed to update public sharing");
        }

        toast.success(
          nextPublished
            ? "Public view-only share link enabled"
            : "Public share link disabled"
        );
      } catch (error) {
        setContentIsPublished(previous);
        toast.error(
          error instanceof Error ? error.message : "Failed to update public sharing"
        );
      } finally {
        setIsSharing(false);
      }
    },
    [contentIsPublished, selectedContentId]
  );

  const submitShareGrant = useCallback(
    async () => {
      if (!selectedContentId) return;
      const email = shareEmail.trim();
      const emails = email ? [...shareEmails, email] : shareEmails;
      const normalizedEmails = Array.from(
        new Set(emails.map((entry) => entry.trim().toLowerCase()).filter(Boolean))
      );

      if (normalizedEmails.length === 0) {
        toast.error("Enter at least one collaborator email");
        return;
      }
      const invalidEmail = normalizedEmails.find(
        (entry) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry)
      );
      if (invalidEmail) {
        toast.error(`${invalidEmail} is not a valid email address`);
        return;
      }

      setIsSharing(true);
      try {
        const results = await Promise.all(
          normalizedEmails.map(async (targetEmail) => {
            const response = await tracedFetch("/api/collaboration/grants", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contentId: selectedContentId,
                email: targetEmail,
                accessLevel: shareAccessLevel,
              }),
            });
            const result = await response.json();

            if (!response.ok || !result.success) {
              throw new Error(
                `${targetEmail}: ${result.error?.message || "Failed to update sharing"}`
              );
            }
            return targetEmail;
          })
        );

        toast.success(
          `${results.length} collaborator${results.length === 1 ? "" : "s"} can ${
            shareAccessLevel === "edit" ? "edit" : "view"
          } this content.`
        );
        setShareEmail("");
        setShareEmails([]);
        await fetchShareGrants();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update sharing");
      } finally {
        setIsSharing(false);
      }
    },
    [fetchShareGrants, selectedContentId, shareAccessLevel, shareEmail, shareEmails]
  );

  const revokeShareGrant = useCallback(
    async (grant: ShareGrant) => {
      if (!selectedContentId) return;

      setIsSharing(true);
      try {
        const response = await tracedFetch("/api/collaboration/grants", {
          method: "DELETE",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contentId: selectedContentId,
            grantId: grant.id,
            userId: grant.userId,
          }),
        });
        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.error?.message || "Failed to revoke sharing");
        }

        setShareGrants((current) => current.filter((item) => item.id !== grant.id));
        toast.success(`${grant.user.email ?? grant.user.username ?? "User"} no longer has access.`);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to revoke sharing");
      } finally {
        setIsSharing(false);
      }
    },
    [selectedContentId]
  );

  // Handlers passed as prop to ToolSurfaceProvider (can't use useRegisterToolHandler
  // here because this component renders the provider — useContext sees the parent, not self)
  // "Show in file tree": make the tree visible (full sidebar, files view),
  // then ask it to open the item's ancestors — adding to what the user has
  // open, never collapsing — scroll it into view only if it is out of view,
  // and pulse the row. The tree consumes the request once it holds the item,
  // so this works even while the sidebar is still mounting.
  const handleRevealInTree = useCallback(() => {
    if (!selectedContentId) return;
    useLeftPanelCollapseStore.getState().setMode("full");
    setActiveView("files");
    useTreeRevealStore.getState().requestReveal(selectedContentId, {
      align: "smart",
      flash: true,
      explicit: true,
    });
  }, [selectedContentId, setActiveView]);

  const toolHandlers = useMemo(() => ({
    "reveal-in-tree": handleRevealInTree,
    "import-markdown": handleImportMarkdown,
    "export-markdown": handleExportMarkdown,
    "export-chat": handleExportChat,
    "copy-link": handleCopyLink,
    "save-as-template": handleSaveAsTemplate,
    "share": handleShareOpen,
    "markdown-source": toggleSourceMode,
  }), [handleRevealInTree, handleImportMarkdown, handleExportMarkdown, handleExportChat, handleCopyLink, handleSaveAsTemplate, handleShareOpen, toggleSourceMode]);

  // Toggle state for the toolbar. Unlike handlers (held in a ref), this must
  // flow as a prop so the pressed styling re-renders when the mode flips.
  const activeToolIds = useMemo(
    () => (sourceMode ? ["markdown-source"] : []),
    [sourceMode]
  );

  // Extension workspace — shown in pane 1 when an extension view is active
  const ExtensionMainWorkspace = useExtensionMainWorkspace(activeView);
  const extensionViewerMatch = useMemo(
    () =>
      // Type facts about another item never claim this one (see contentTypeFor).
      // Synthetic ids (reader:…) still match on their prefix.
      contentTypeFor === selectedContentId
        ? {
            selectedContentId,
            contentType,
            mimeType: contentMimeType,
            externalResourceType: contentExternalResourceType,
          }
        : { selectedContentId, contentType: null, mimeType: null, externalResourceType: null },
    [selectedContentId, contentTypeFor, contentType, contentMimeType, contentExternalResourceType]
  );
  const ExtensionContentViewer = useExtensionContentViewer(extensionViewerMatch);

  // The content's own scroll region — the folder grid/list/kanban, the database
  // table, the PDF page, the image. Separate from the "note" region that
  // `ExpandableEditor` / `MarkdownEditor` own, because both render for the SAME
  // contentId and would otherwise fight over one remembered offset.
  //
  // The ref goes on the WRAPPER, not the real scroller: `FolderViewer`
  // delegates to per-view components that each own their own `overflow-auto`,
  // and `DataTableViewer` scrolls its virtualized container. The hook's
  // capture-phase listener and scroller lookup find whichever one is live, so
  // no viewer needs to be touched individually.
  //
  // DISABLED when an extension owns the viewer. Such a viewer keeps position in
  // its own, better vocabulary — the reader saves a CFI locator through
  // `readerApi.saveProgress`, a semantic spot in the book — and a pixel offset
  // would be both meaningless against repagination and a second writer racing
  // the first. It is also where `findScrollableElement` is least trustworthy:
  // the reader nests TOC, annotations and details scrollers around the text.
  // Gated on the registry answer, not on a content-type list, so a disabled
  // extension needs no conditional here and a new viewer inherits the rule.
  const primaryViewportRef = useViewportMemory(selectedContentId, "primary", {
    enabled: !ExtensionContentViewer,
  });

  // Inbox core view — full-panel takeover in the primary pane
  // WARM PAINT DURING RENDER (CONTENT-LOAD-CASCADE §3.9, completed). The load
  // effect's warm path runs after the first paint; by then the render guard
  // below has already returned a skeleton for the new id — one visible frame,
  // and an unmount of the editor subtree (and its collaboration provider),
  // which is exactly what caching the payload was meant to prevent. React's
  // "adjust state when a prop changes" form applies the cached facts here,
  // before anything commits: a synchronous re-render, no skeleton, no unmount.
  // Pure setters only (applyContentFacts); the effect does the rest.
  //
  // The gate lives in pane-paint.ts (model-checked by `pnpm pane:paint:check`)
  // — it must never consult `warmAppliedFor`; see the module header for the
  // stuck-skeleton bug that did. applyContentFacts stamps contentTypeFor, so
  // this cannot loop.
  if (
    needsRenderWarmPaint({
      selectedId: selectedContentId,
      isPageTemplateTab,
      contentTypeFor,
      warmAppliedFor,
    })
  ) {
    const warmNow = readTabPayload<ContentResponse["data"]>(selectedContentId);
    if (warmNow) {
      setWarmAppliedFor(selectedContentId);
      applyContentFacts(warmNow.data);
    }
  }

  if (activeView === "inbox" && paneId === "top-left") {
    return (
      <ToolSurfaceProvider contentType={null} handlers={toolHandlers}>
        <InboxMainWorkspace />
      </ToolSurfaceProvider>
    );
  }

  if (ExtensionMainWorkspace && paneId === "top-left") {
    return (
      <ToolSurfaceProvider contentType={null} handlers={toolHandlers}>
        {createElement(ExtensionMainWorkspace)}
        {process.env.NODE_ENV === "development" && <ToolDebugPanel />}
      </ToolSurfaceProvider>
    );
  }

  // Welcome screen when no note selected
  if (!selectedContentId) {
    return (
      <div className="flex-1 overflow-auto p-8">
        <div className="prose dark:prose-invert mx-auto max-w-3xl">
          
        </div>
      </div>
    );
  }

  // Loading state — staged skeleton mirroring the editor layout (title +
  // paragraph blocks) rather than a bare "Loading…" so the structure reads as
  // arriving. Shares the same skeleton as the page-level Suspense fallback.
  //
  // Also while the type/data state still describes the PREVIOUS item (the
  // first render after a switch runs before the load effect): no viewer may
  // draw the new id with it — a link viewer auto-fetched the old URL's preview
  // under the new id, the book reader opened a session. Errors still show.
  if (
    showsLoadingSkeleton({
      selectedId: selectedContentId,
      isLoading,
      error,
      contentTypeFor,
    })
  ) {
    return <EditorSkeleton />;
  }

  // Render content based on type
  let contentElement: React.ReactNode;
  // A quad pane is short on height: a note's toolbar moves into its title row
  // (owner, 2026-10-08) instead of taking a row of its own above it. Decided
  // in the note branch below, where that title row exists.
  let toolbarInTitleRow = false;
  const isReadOnlyPageTemplate =
    contentType === "page-template" && Boolean(contentData?.isSystem);
  const templateWarningText =
    contentType === "page-template"
      ? isReadOnlyPageTemplate
        ? "You are viewing a system page template. It can be used to create notes, but it cannot be edited."
        : "You are editing a page template. Changes here affect future notes created from this template."
      : null;

  if (error) {
    contentElement = (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <div className="text-sm text-ink-danger mb-2">Failed to load content</div>
          <div className="text-xs text-ink-muted">{error}</div>
          {isTempContentId(selectedContentId) && (
            <button
              type="button"
              onClick={() => closeContentTabs([selectedContentId])}
              className="mt-3 rounded border border-border px-3 py-1 text-xs hover:bg-wash-1"
            >
              Close tab
            </button>
          )}
        </div>
      </div>
    );
  } else if (contentType === "dm-thread" && selectedContentId) {
    contentElement = <DmThreadTab threadId={selectedContentId.slice(3)} />;
  } else if (ExtensionContentViewer && selectedContentId) {
    contentElement = (
      <ExtensionContentViewer
        paneId={paneId}
        {...extensionViewerMatch}
        selectedContentId={selectedContentId}
      />
    );
  } else if (contentType === "file" && selectedContentId) {
    contentElement = <FileViewer contentId={selectedContentId} title={noteTitle} />;
  }

  else if (contentType === "folder" && selectedContentId) {
    contentElement = (
      <FolderViewer
        contentId={selectedContentId}
        paneId={paneId}
        title={noteTitle}
        viewMode={contentData?.viewMode || "list"}
        sortMode={contentData?.sortMode || null}
        viewPrefs={contentData?.viewPrefs || {}}
        includeReferencedContent={contentData?.includeReferencedContent || false}
        section={{ collapsed: folderContents.collapsed, onToggle: folderContents.toggle }}
      />
    );
  } else if (contentType === "external" && contentData) {
    contentElement = (
      <ExternalViewer
        contentId={selectedContentId}
        title={noteTitle}
        url={contentData.url}
        subtype={contentData.subtype}
        readingStatus={contentData.readingStatus}
        description={contentData.description}
        resourceType={contentData.resourceType}
        resourceRelationship={contentData.resourceRelationship}
        userIntent={contentData.userIntent}
        sourceDomain={contentData.sourceDomain}
        sourceHostname={contentData.sourceHostname}
        faviconUrl={contentData.faviconUrl}
        preserveHtml={contentData.preserveHtml}
        preservedHtmlCapturedAt={contentData.preservedHtmlCapturedAt}
        captureMetadata={contentData.captureMetadata}
        preview={contentData.preview}
      />
    );
  } else if (contentType === "chat") {
    contentElement = (
      <ChatViewer
        contentId={selectedContentId}
        title={noteTitle}
        messages={contentData?.messages || []}
        metadata={contentData?.metadata}
      />
    );
  } else if (contentType === "data" && selectedContentId) {
    contentElement = (
      <DataTableViewer contentId={selectedContentId} title={noteTitle} />
    );
  } else if (contentType === "visualization") {
    contentElement = (
      <VisualizationViewer
        contentId={selectedContentId}
        title={noteTitle}
        engine={contentData?.engine}
        config={contentData?.config}
        data={contentData?.data}
        collaborationRuntime={collaborationRuntime}
        isReadOnly={!!ownedByNote}
        ownerNoteInfo={
          ownedByNote
            ? { noteId: ownedByNote.id, noteTitle: ownedByNote.title }
            : null
        }
      />
    );
  } else if (contentType === "data") {
    contentElement = (
      <DataViewer
        title={noteTitle}
        mode={contentData?.mode}
        source={contentData?.source}
        schema={contentData?.schema}
      />
    );
  } else if (contentType === "hope") {
    contentElement = (
      <HopeViewer
        title={noteTitle}
        kind={contentData?.kind}
        status={contentData?.status}
        description={contentData?.description}
      />
    );
  } else if (contentType === "workflow") {
    contentElement = (
      <WorkflowViewer
        title={noteTitle}
        engine={contentData?.engine}
        definition={contentData?.definition}
        enabled={contentData?.enabled}
      />
    );
  } else if ((contentType === "code" || contentType === "html") && selectedContentId) {
    // Before this branch both fell through to the NOTE editor below: a blank
    // "Start writing…" page over a file that had content.
    contentElement = contentData ? (
      <CodeContentViewer
        key={selectedContentId}
        contentId={selectedContentId}
        title={noteTitle}
        kind={contentType}
        text={(contentType === "html" ? contentData.html : contentData.code) ?? ""}
        language={contentType === "code" ? contentData.language : null}
        bodyHash={contentData.bodyHash ?? null}
        enclosingDemo={contentData.enclosingDemo ?? null}
      />
    ) : (
      <div className="flex h-full items-center justify-center text-sm text-ink-muted">
        This file has no content to show.
      </div>
    );
  } else if (noteContent) {
    // Embed mode renders the note alone; no Contents section there.
    // Every note can hold content (containers.ts). Its Contents section shows
    // once it holds something — an empty section under every note would be
    // clutter — and always for a charter (#327 showed it from the start).
    const noteHolds = noteKnownToTree ? noteHoldsInTree : payloadHeldCount > 0;
    const showNoteContents =
      contentType === "note" &&
      !isEmbedMode &&
      (noteHolds || charterInTree || payloadSaysCharter);
    toolbarInTitleRow =
      isQuadPane &&
      !isEmbedMode &&
      contentType !== "page-template" &&
      Boolean(selectedContentId) &&
      !selectedContentId?.startsWith("person:");
    // Render debug view based on selected mode
    const renderDebugView = () => {
      switch (viewMode) {
        case "json":
          return <JSONDebugView content={noteContent} title={noteTitle} />;
        case "tree":
          return <TreeDebugView content={noteContent} title={noteTitle} />;
        case "markdown":
          return <MarkdownDebugView content={noteContent} title={noteTitle} />;
        case "metadata":
          return <MetadataDebugView content={noteContent} title={noteTitle} />;
        default:
          return <JSONDebugView content={noteContent} title={noteTitle} />;
      }
    };

    // A quad pane's toolbar, on the title's own line (see toolbarInTitleRow).
    // It keeps its natural width up to 55% of the line; the title takes the
    // rest and truncates. Being INSIDE the title line (not a sibling of the
    // title column) is what lets the breadcrumb below span the full width.
    const inlineToolbar = toolbarInTitleRow ? (
      <div className="ml-auto flex min-w-0 max-w-[55%] shrink-0 items-center pl-2">
        <ContentToolbar contentId={selectedContentId} inline />
      </div>
    ) : null;

    // Main editor component
    const editorElement = (
      <div className="flex flex-col h-full">
        {/* Note title header with debug toggle. pt-2, not pt-6: the content
            toolbar right above already pads its row, and the two stacked into
            a ~40px hole between the icons and the title (owner, 2026-10-08). */}
        {!isEmbedMode && (
          <div
            data-compact={isQuadPane ? "" : undefined}
            className="doc-title-header group/title flex-none px-6 pt-2 pb-4 flex items-start justify-between shadow-[0_4px_8px_-2px_rgba(15,23,42,0.08),0_10px_24px_-6px_rgba(15,23,42,0.05)]">
            {isTitleEditing ? (
              <div className="mr-4 flex min-w-0 flex-1 flex-col">
                <div className="flex min-w-0 items-center gap-3">
                  <input
                    ref={titleInputRef}
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={handleTitleCommit}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); handleTitleCommit(); }
                      if (e.key === "Escape") { e.preventDefault(); setIsTitleEditing(false); }
                    }}
                    className="min-w-0 flex-1 text-3xl font-semibold text-ink bg-transparent border-b border-primary/40 focus:border-primary focus:outline-none mb-0"
                  />
                  {selectedContentId && contentType !== "page-template" && (
                    <AddDescriptionButton
                      contentId={selectedContentId}
                      place="title"
                      onBeforeAdd={handleTitleCommit}
                    />
                  )}
                </div>
                {selectedContentId && contentType !== "page-template" && (
                  <DescriptionText contentId={selectedContentId} place="title" lines={isQuadPane ? 1 : 2} />
                )}
              </div>
            ) : null}
            {isTitleEditing ? inlineToolbar : (
              <div className="mr-4 flex min-w-0 flex-1 flex-col">
                <div className="flex min-w-0 items-start gap-3">
                {/* One line, never wrapped (owner, 2026-10-08): a long title
                    ends in "…" and shows whole in its tooltip. */}
                <h1
                  className={`doc-title-text min-w-0 truncate text-3xl font-semibold text-ink mb-0 transition-opacity ${
                    isReadOnlyPageTemplate
                      ? "cursor-default"
                      : "cursor-text hover:opacity-80"
                  }`}
                  title={`${noteTitle}\n${
                    contentType === "page-template"
                      ? isReadOnlyPageTemplate
                        ? "System template (read-only)"
                        : "Click to rename template"
                      : "Click to rename"
                  }`}
                  onClick={isReadOnlyPageTemplate ? undefined : handleTitleEditStart}
                >
                  {noteTitle}
                </h1>
                {(contentData?.metadata as { markdownDegraded?: boolean } | undefined)
                  ?.markdownDegraded && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300/80 surface-warning px-2 py-1 text-xs font-medium"
                    title="Some markdown couldn't be converted to rich text — content is preserved as plain paragraphs. Run `pnpm notes:regen` to restore formatting."
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Formatting degraded
                  </span>
                )}
                {contentType === "page-template" && templateWarningText ? (
                  <TooltipProvider delayDuration={150}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-300/80 surface-warning px-2 py-1 text-xs font-medium">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Template
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" className="max-w-xs text-xs">
                        {templateWarningText}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                ) : null}
                {selectedContentId && contentType !== "page-template" && (
                  <AddDescriptionButton
                    contentId={selectedContentId}
                    place="title"
                    className="pointer-events-none mt-1 opacity-0 transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/title:pointer-events-auto group-hover/title:opacity-100 [@media(pointer:coarse)]:hidden"
                  />
                )}
                {inlineToolbar}
                </div>
                {selectedContentId && contentType !== "page-template" && (
                  <DescriptionText contentId={selectedContentId} place="title" lines={isQuadPane ? 1 : 2} />
                )}
                {selectedContentId && (
                  <ContentPathBreadcrumb
                    contentId={selectedContentId}
                    currentTitle={noteTitle}
                    currentContentType={contentType}
                    paneId={paneId}
                  />
                )}
              </div>
            )}
            {/* The markdown source toggle used to live here. It moved to the
                toolbar (TOOL_REGISTRY "markdown-source", order 10) — it is a
                view control like the rest of the toolbar, and the title row
                needs its width back on phones. */}
            <div className="flex flex-none items-center gap-1">
              {process.env.NODE_ENV === "development" && !isMultiPane && <DebugViewToggle />}
            </div>
          </div>
        )}

        {contentType === "page-template" && templateWarningText ? (
          <div className="mx-6 mb-4 rounded-xl border border-amber-200 surface-warning px-4 py-3 text-sm">
            {isReadOnlyPageTemplate
              ? "Viewing a system page template. It can be used to create notes, but it is read-only here."
              : "Editing a page template. Changes here affect future notes created from this template."}
          </div>
        ) : null}


        {/* Editor — kept MOUNTED (hidden) in source mode so the collab Y.doc
            connection and the live editor instance survive; applySourceMode
            writes the edited markdown back through that instance (Y.doc for
            collab notes, REST for plain ones). */}
        <div className="flex-1 overflow-hidden">
          <div className={sourceMode ? "hidden" : "h-full"}>
            <MarkdownEditor
              contentId={selectedContentId ?? undefined}
              title={noteTitle}
              parentId={contentParentId}
              content={noteContent}
              onSave={handleSave}
              onStatsChange={handleStatsChange}
              onOutlineChange={handleOutlineChange}
              onWikiLinkClick={handleWikiLinkClick}
              fetchNotesForWikiLink={fetchNotesForWikiLink}
              promoteRowForWikiLink={promoteRowForWikiLink}
              fetchTags={fetchTags}
              createTag={createTag}
              fetchPeopleMentions={fetchPeopleMentions}
              onPersonMentionClick={handlePersonMentionClick}
              autoSaveDelay={2000}
              editable={!isReadOnlyPageTemplate}
              collaborationEnabled={contentType === "note" ? collaborationEnabled : false}
              collaborationRuntime={collaborationRuntime}
              onCollaborationSyncChange={handleCollaborationSyncChange}
              compact={isEmbedMode}
              edgeToEdge={isEmbedMode}
            />
          </div>
          {sourceMode && (
            <MarkdownSourceView
              value={sourceDraft}
              onChange={setSourceDraft}
              onApply={applySourceMode}
              editable={!isReadOnlyPageTemplate}
            />
          )}
        </div>

        {/* A note holds content (containers.ts): what's filed under it
            shows below its body, in the same views a folder has. Collapsed
            by default — a note is opened to be read (D6); the section
            remembers per note once toggled. */}
        {showNoteContents && selectedContentId && (
          <div
            className={
              noteContents.collapsed
                ? "flex-none"
                : "flex h-[45%] min-h-[220px] flex-none flex-col"
            }
          >
            <FolderViewer
              contentId={selectedContentId}
              paneId={paneId}
              title={noteTitle}
              viewMode={
                (noteContentsView?.viewMode as FolderViewMode | undefined) ?? "list"
              }
              sortMode={noteContentsView?.sortMode ?? null}
              viewPrefs={noteContentsView?.viewPrefs ?? EMPTY_VIEW_PREFS}
              includeReferencedContent={
                noteContentsView?.includeReferencedContent ?? false
              }
              section={{
                collapsed: noteContents.collapsed,
                onToggle: noteContents.toggle,
              }}
            />
          </div>
        )}
      </div>
    );

    // Wrap in split pane if debug panel is visible
    if (isDebugPanelVisible && !isMultiPane && process.env.NODE_ENV === "development") {
      contentElement = (
        <Allotment defaultSizes={[60, 40]}>
          <Allotment.Pane minSize={300}>{editorElement}</Allotment.Pane>
          <Allotment.Pane minSize={300}>{renderDebugView()}</Allotment.Pane>
        </Allotment>
      );
    } else {
      contentElement = editorElement;
    }
  } else {
    contentElement = null;
  }

  // For non-note content types, append the expandable notes editor
  // This lets any content type (file, folder, external, etc.) have attached notes
  const isVirtualExtensionContent = Boolean(
    selectedContentId && resolveExtensionVirtualContentType(selectedContentId)
  );
  const isNonNoteContent =
    !isVirtualExtensionContent &&
    contentType &&
    contentType !== "note" &&
    contentType !== "page-template" &&
    contentType !== "person-profile" &&
    selectedContentId &&
    !error;
  // Folders put their notes ON TOP and their Contents section below (owner,
  // 2026-12-02) — the same order a charter has (body, then Contents). The
  // above/below toggle still governs every other non-note type.
  const isFolderLayout = contentType === "folder";
  const effectiveNotesPosition = isFolderLayout ? "above" : notesPanelPosition;

  // Render navigation once, then content below
  return (
    <ToolSurfaceProvider
      contentType={
        contentType === "person-profile" || contentType === "page-template"
          ? null
          : (contentType as ToolContentType) ?? null
      }
      handlers={toolHandlers}
      activeToolIds={activeToolIds}
    >
      <div
        className={`flex min-h-0 flex-col overflow-hidden ${
          contentFullscreen ? "fixed inset-y-0 right-0 z-[200] surface-base" : "h-full"
        }`}
        // Full screen stops at the collapsed left rail (48px) so it never
        // covers it; the expanded sidebar (and the right panel) may overlap.
        style={contentFullscreen ? { left: fullscreenLeftInset } : undefined}
        onPointerDownCapture={() => {
          if (activeTabId) {
            pinContentTab(activeTabId);
          }
        }}
        onFocusCapture={() => {
          if (activeTabId) {
            pinContentTab(activeTabId);
          }
        }}
      >
        {selectedContentId &&
          !selectedContentId.startsWith("person:") &&
          !isVirtualExtensionContent &&
          contentType !== "page-template" &&
          !isEmbedMode &&
          !toolbarInTitleRow && <ContentToolbar contentId={selectedContentId} />}

        {/* Save-conflict resolution (stale-tab / concurrent-edit overwrite).
            Mounted at the TOP LEVEL, above every layout branch, deliberately.
            It used to sit inside the note editor's title header, which only the
            note branch renders — so a conflict raised on a folder/charter body,
            a database, or any other non-note content had no visible exit: the
            stashed draft replaced the view on every load and handleSave paused
            every save, silently and indefinitely ("Career Hunt II",
            2026-09-15). Whatever can raise a conflict must be able to show its
            way out, so this renders regardless of content type. */}
        <SaveConflictBanner
          active={Boolean(activeConflict)}
          onKeepMine={handleConflictKeepMine}
          onTakeTheirs={handleConflictTakeTheirs}
          onCompare={handleConflictCompare}
        />
        <SaveConflictDiff
          open={conflictDiff.open}
          mine={activeConflict?.mine ?? null}
          theirs={conflictDiff.theirs}
          theirsUpdatedAt={conflictDiff.theirsUpdatedAt}
          loading={conflictDiff.loading}
          error={conflictDiff.error}
          onKeepMine={handleConflictKeepMine}
          onTakeTheirs={handleConflictTakeTheirs}
          onClose={closeConflictDiff}
        />
        {isNonNoteContent ? (
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            {effectiveNotesPosition === "above" && (
              <ExpandableEditor
                contentId={selectedContentId}
                contentType={contentType}
                noteContent={noteContent}
                onSave={handleSave}
                onWikiLinkClick={handleWikiLinkClick}
                fetchNotesForWikiLink={fetchNotesForWikiLink}
                promoteRowForWikiLink={promoteRowForWikiLink}
                fetchTags={fetchTags}
                createTag={createTag}
                fetchPeopleMentions={fetchPeopleMentions}
                onPersonMentionClick={handlePersonMentionClick}
                onSaveAsPageTemplate={handleSaveAsTemplate}
                fill={isFolderLayout && folderContents.collapsed}
                positionLocked={isFolderLayout}
                placement={effectiveNotesPosition}
              />
            )}
            {promotedRowBanner}
            {propsStripAbove}
            <div
              ref={primaryViewportRef}
              // The notes drawer measures this to know how far its resize handle
              // may go without taking the viewer's last 150px.
              data-notes-viewer
              className={
                isFolderLayout && folderContents.collapsed
                  ? "flex-none"
                  : "flex-1 min-h-[150px] overflow-auto"
              }
            >
              {contentElement}
            </div>
            {propsStripBelow}
            {effectiveNotesPosition !== "above" && (
              <ExpandableEditor
                contentId={selectedContentId}
                contentType={contentType}
                noteContent={noteContent}
                onSave={handleSave}
                onWikiLinkClick={handleWikiLinkClick}
                fetchNotesForWikiLink={fetchNotesForWikiLink}
                promoteRowForWikiLink={promoteRowForWikiLink}
                fetchTags={fetchTags}
                createTag={createTag}
                fetchPeopleMentions={fetchPeopleMentions}
                onPersonMentionClick={handlePersonMentionClick}
                onSaveAsPageTemplate={handleSaveAsTemplate}
                placement={effectiveNotesPosition}
              />
            )}
          </div>
        ) : promotedRowBanner ? (
          // A promoted row's page is a NOTE, so it renders here — the
          // provenance banner and Properties strip were originally mounted
          // only in the non-note branch above, which is why neither ever
          // appeared on a row page (owner report, 2026-08-27). The inner
          // wrapper stays overflow-free: the editor manages its own scroll.
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            {promotedRowBanner}
            {propsStripAbove}
            <div className="min-h-0 flex-1 overflow-auto">{contentElement}</div>
            {propsStripBelow}
          </div>
        ) : (
          contentElement
        )}
        {process.env.NODE_ENV === "development" && !isMultiPane && <ToolDebugPanel />}
      </div>
      <SaveAsPageTemplateDialog
        open={templateDialogOpen}
        onOpenChange={setTemplateDialogOpen}
        noteTitle={noteTitle}
        tiptapJson={noteContent}
        customIcon={contentCustomIcon}
        iconColor={contentIconColor}
      />
      <Dialog open={shareDialogOpen} onOpenChange={setShareDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share Content</DialogTitle>
            <DialogDescription>
              Manage public view-only sharing and signed-in collaborator access.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-lg border border-border p-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Public share link</p>
                  <p className="mt-1 text-xs text-ink-muted">
                    Anyone with this link can view this content at `/share`.
                  </p>
                </div>
                <Button
                  type="button"
                  variant={contentIsPublished ? "outline" : "default"}
                  disabled={isSharing}
                  onClick={() => updatePublicShare(!contentIsPublished)}
                >
                  {contentIsPublished ? "Disable" : "Enable"}
                </Button>
              </div>
              {contentIsPublished ? (
                <div className="mt-3 flex gap-2">
                  <Input readOnly value={getPublicShareUrl()} />
                  <Button type="button" variant="outline" onClick={copyPublicShareLink}>
                    Copy
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor={`share-email-${paneId}`}>
                Collaborator emails
              </label>
              <div className="flex min-h-10 flex-wrap items-center gap-2 rounded-md border border-input surface-base px-2 py-1 shadow-sm focus-within:ring-1 focus-within:ring-ring">
                {shareEmails.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1 rounded-full bg-wash-2 px-2 py-1 text-xs text-ink-muted"
                  >
                    {email}
                    <button
                      type="button"
                      className="rounded-full px-1 text-ink-muted hover:bg-wash-1 hover:text-ink"
                      onClick={() => removeShareEmailEntry(email)}
                      aria-label={`Remove ${email}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  id={`share-email-${paneId}`}
                  type="text"
                  value={shareEmail}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value.includes(",") || value.includes(";")) {
                      addShareEmailEntries(value);
                    } else {
                      setShareEmail(value);
                    }
                  }}
                  onBlur={() => addShareEmailEntries(shareEmail)}
                  onKeyDown={(event) => {
                    if (event.key === "Tab" || event.key === "Enter" || event.key === ",") {
                      event.preventDefault();
                      addShareEmailEntries(shareEmail);
                    }
                    if (event.key === "Backspace" && !shareEmail && shareEmails.length > 0) {
                      setShareEmails((current) => current.slice(0, -1));
                    }
                  }}
                  placeholder={shareEmails.length === 0 ? "person@example.com" : "Add another"}
                  className="min-w-[14rem] flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-ink-muted"
                />
              </div>
              <p className="text-xs text-ink-muted">
                Press comma, tab, enter, or click away to add each address.
              </p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor={`share-access-${paneId}`}>
                Access level
              </label>
              <select
                id={`share-access-${paneId}`}
                value={shareAccessLevel}
                onChange={(event) =>
                  setShareAccessLevel(event.target.value === "edit" ? "edit" : "view")
                }
                className="h-9 w-full rounded-md border border-input surface-base px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="view">View only</option>
                <option value="edit">Can edit</option>
              </select>
            </div>
            <div className="rounded-lg border border-border">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Signed-in collaborators</p>
                  <p className="text-xs text-ink-muted">
                    View grants can open `/share`; edit grants can use `/content`.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isShareGrantsLoading}
                  onClick={fetchShareGrants}
                >
                  Refresh
                </Button>
              </div>
              <div className="max-h-48 overflow-y-auto">
                {isShareGrantsLoading ? (
                  <p className="px-3 py-4 text-sm text-ink-muted">
                    Loading collaborators...
                  </p>
                ) : shareGrants.length === 0 ? (
                  <p className="px-3 py-4 text-sm text-ink-muted">
                    No signed-in collaborators have been added.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {shareGrants.map((grant) => {
                      const displayName =
                        grant.user.username || grant.user.email || "Unknown user";
                      const grantedAt = new Date(grant.grantedAt).toLocaleDateString();

                      return (
                        <div
                          key={grant.id}
                          className="flex items-center justify-between gap-3 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{displayName}</p>
                            <p className="truncate text-xs text-ink-muted">
                              {grant.user.email}
                            </p>
                            <p className="text-xs text-ink-muted">
                              {grant.accessLevel === "edit" ? "Can edit" : "View only"} · Added{" "}
                              {grantedAt}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isSharing}
                            onClick={() => revokeShareGrant(grant)}
                          >
                            Revoke
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <p className="text-xs text-ink-muted">
              Signed-in users with edit access should use `/content` for live
              collaboration. Public `/share` access is view-only.
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              disabled={isSharing}
              onClick={submitShareGrant}
            >
              {isSharing ? "Updating..." : "Apply Access"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ToolSurfaceProvider>
  );
}
