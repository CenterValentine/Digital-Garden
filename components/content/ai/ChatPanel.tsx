/**
 * ChatPanel (Right Sidebar)
 *
 * Transient streaming chat panel. Messages are per-session and reset when
 * the user switches to a different content node.
 * "Save conversation" creates a persistent chat ContentNode.
 *
 * Engine boilerplate (useChat setup, mention search, command items,
 * input state, auto-scroll) lives in `useConversationEngine`. This file
 * owns sidebar-specific concerns: AI editor orchestration, tool-result
 * interception for edit payloads, content-switch reset, save-to-node.
 */

"use client";

import { useRef, useEffect, useCallback, useState, useMemo } from "react";
import { usePathname } from "next/navigation";
import { Trash2, Bot, Pencil, Maximize2, ChevronDown, Link2, PenLine, X } from "lucide-react";
import { PROVIDER_CATALOG } from "@/lib/domain/ai/providers/catalog";
import { getProviderTheme } from "@/lib/design/system/ai-providers";
import { useResolvedTheme } from "@/lib/features/theme/useResolvedTheme";
import { ProviderIcon } from "./ProviderIcon";
import {
  PROPOSAL_REVISE_EVENT,
  latestProposalIndexByKind,
  useExistingDatabases,
} from "./use-proposal-revision";
import { toast } from "sonner";
import { useEditorInstanceStore } from "@/state/editor-instance-store";
import {
  AiEditOrchestrator,
  buildOutline,
  findTextInDoc,
  formatOutline,
  handleMissMessage,
  parseEditPayload,
  resolveHandle,
  visibleTextBetween,
  type SearchRange,
} from "@/lib/domain/editor/ai";
import { ChatMessage } from "./ChatMessage";
import {
  ModelSwitchDivider,
  ModelRouteNotices,
} from "./ModelSwitchDivider";
import { ChatControlPanel } from "./ChatControlPanel";
import { ContextLedger } from "./ContextLedger";
import { ContextLineDivider } from "./ContextLineDivider";
import { useContextMarks, type PersistMarks } from "@/lib/domain/ai/use-context-marks";
import { lastUserMessageIndex, readContextMarks } from "@/lib/domain/ai/context-marks";
import { vendorOf } from "@/lib/domain/ai/context-ledger";
import { computeModelRouteDecorations } from "@/lib/domain/ai/model-directive";
import {
  bulkReadFoldStates,
  duplicatePartStates,
  perceptionFoldStates,
  supersedeBulkReads,
  supersedePerceptionHistory,
} from "@/lib/domain/ai/context-diet";
import { aggregateSessionUsage } from "@/lib/features/ai-connections/usage/pricing";
import { REVERT_SNAPSHOT_KEY } from "@/lib/domain/ai/compact-tool-outputs";
import { deriveTargetSeed } from "@/lib/domain/ai/output-target";
import { ChatInput } from "./ChatInput";
import { FolderContextChips } from "@/components/content/ai/FolderContextChips";
import { FollowUpsStrip } from "./FollowUpsStrip";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { MakeAndModelPicker } from "./MakeAndModelPicker";
import {
  ScribeRungPicker,
  resolveScribeSelection,
  useScribeRungModelsConfig,
} from "./scribe/ScribeRungPicker";
import { cn } from "@/lib/core/utils";
import { LedgerRow, ScribeEmptyState, ScribeWorking, useLedgerTimes } from "./scribe/ScribeLedger";
import ledgerStyles from "./scribe/scribe.module.css";
import { FOCUS_RING, HOVER_WASH } from "./scribe/scribe-classes";
import { useScribeStore } from "@/state/scribe-store";
import { useAIChatStore } from "@/state/ai-chat-store";
import { useSettingsStore } from "@/state/settings-store";
import { chatDraftKey } from "@/lib/domain/ai/chat-draft-key";
import { viewCount } from "@/lib/domain/ai/conversation-mirror";
import { useChatUnreadStore } from "@/state/chat-unread-store";
import {
  useConversationEngine,
  type ClientEditOutcome,
  type ClientEditRequest,
} from "@/lib/domain/ai/use-conversation-engine";
import {
  useConversationBinding,
  type PersistFinishPayload,
} from "@/lib/domain/ai/use-conversation-binding";
import { useContentStore } from "@/state/content-store";
import { detectMixedProvider } from "@/lib/design/system/ai-providers";
import type { AIProviderId } from "@/lib/domain/ai/types";
import type { UIMessage } from "ai";
import type { JSONContent } from "@tiptap/core";

interface ChatPanelProps {
  contentId?: string | null;
  /**
   * When set, the panel is bound to this Conversation entity:
   *   - Messages load from `/api/conversations/[id]` on mount
   *   - New turns persist to `/api/conversations/[id]/messages` via onFinish
   *   - The conversationId is forwarded to the chat route in the body
   *     so the mention interceptor can write auto-associations
   *
   * Without it, the panel is transient (existing behavior).
   */
  conversationId?: string | null;
  /**
   * Called when the user confirms deletion of the bound conversation.
   * The parent (`MultiConversationSidebar`) issues the DELETE API call
   * and refreshes its tab list. Without this prop, the trash button
   * just clears the local message view (transient-mode semantics).
   */
  onDeleteConversation?: (conversationId: string) => Promise<void> | void;
  /**
   * Called after a successful auto-title generation so the parent can
   * refresh its tab list (the tab label reflects the new title).
   */
  onTitleChanged?: (conversationId: string) => void;
  /**
   * Called after a branch/fork creates a new conversation, so the parent
   * (`MultiConversationSidebar`) can refresh its tabs and activate it.
   */
  onForked?: (newConversationId: string) => void;
  /**
   * Stage 2 (transient auto-promote). When the panel is in transient
   * mode (no conversationId yet) and the user sends a first message,
   * the panel POSTs `/api/conversations` to create a new conversation,
   * then fires this callback so the parent can `setActiveId(newId)`
   * and refresh tabs. The first message is queued and re-sent through
   * the now-bound engine, so the response streams + persists normally.
   *
   * Without this prop, the panel stays transient (legacy scratch-pad
   * behavior) — messages live in memory only and disappear on reload.
   */
  onTransientPromoted?: (newConversationId: string) => void;
  /**
   * Scribe (SCRIBE-PLAN P8): the panel is the Scribe sheet's chat. No
   * content root; the rung picker replaces the make/model picker and its
   * resolved model is forced into the engine (pinned); content-node
   * affordances (open in page, copy link, branch) and the target chips are
   * hidden; `scribe` / `launchedFrom` / the gateway `connectionId` ride the
   * body. Messages, approvals, proposal cards and follow-ups are unchanged.
   */
  surface?: "scribe" | "window";
  /**
   * `surface="window"`: the panel is the body of a chat block in a note. The
   * block draws its own header, the model is this block's own, and its unsent
   * draft is kept under `draftScope` (see the engine's param docs).
   */
  draftScope?: string;
  /** Composer text for a chat that has no saved draft. */
  initialInput?: string;
  /** The bound chat's title, once known and whenever it changes. */
  onConversationTitle?: (title: string | null) => void;
  /** The bound chat was deleted, or belongs to someone else. */
  onConversationMissing?: (conversationId: string) => void;
}

/**
 * The panel the user last touched. Cards inside a transcript talk to the
 * composer through window events; with several panels on screen (the sidebar,
 * chat blocks in a note) only the one holding the card may answer.
 */
let lastTouchedPanel: string | null = null;

/**
 * Browser side panel only: the last target folder the user picked there.
 * App chats derive their target from the content they're rooted to, but a
 * browser chat has no such root — remembering the pick is what keeps it
 * placeful across pages and sessions (BROWSER-REACH decision #7).
 */
const NO_MESSAGES: UIMessage[] = [];

const PANEL_TARGET_KEY = "dg-panel-target-folder";

function readRememberedPanelTarget(): {
  id: string;
  title: string | null;
} | null {
  try {
    const raw = localStorage.getItem(PANEL_TARGET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; title?: unknown };
    if (typeof parsed?.id !== "string") return null;
    return {
      id: parsed.id,
      title: typeof parsed.title === "string" ? parsed.title : null,
    };
  } catch {
    return null;
  }
}

export function ChatPanel({
  contentId,
  conversationId,
  onDeleteConversation,
  onTitleChanged,
  onForked,
  onTransientPromoted,
  surface,
  draftScope,
  initialInput,
  onConversationTitle,
  onConversationMissing,
}: ChatPanelProps) {
  const isScribe = surface === "scribe";
  const isWindow = surface === "window";
  const [panelId] = useState(() => crypto.randomUUID());
  const touchPanel = useCallback(() => {
    lastTouchedPanel = panelId;
  }, [panelId]);
  useEffect(
    () => () => {
      // A closed panel can't answer; let the ones still open do it.
      if (lastTouchedPanel === panelId) lastTouchedPanel = null;
    },
    [panelId],
  );
  const ownsCardEvent = useCallback(
    () => lastTouchedPanel === null || lastTouchedPanel === panelId,
    [panelId],
  );
  // A chat block's own model: a new chat starts from the last explicit pick,
  // like any blank chat; a loaded one from its last answer (onRestoreModel).
  const [windowModel, setWindowModel] = useState<{
    providerId: string;
    modelId: string;
  } | null>(() => {
    if (!isWindow) return null;
    const { lastExplicitProviderId, lastExplicitModelId } = useAIChatStore.getState();
    if (lastExplicitProviderId && lastExplicitModelId) {
      return { providerId: lastExplicitProviderId, modelId: lastExplicitModelId };
    }
    const ai = useSettingsStore.getState().ai;
    return ai?.providerId && ai?.modelId
      ? { providerId: ai.providerId, modelId: ai.modelId }
      : null;
  });
  const restoreWindowModel = useCallback((nextProviderId: string, nextModelId: string) => {
    setWindowModel({ providerId: nextProviderId, modelId: nextModelId });
  }, []);
  // ─── Stage 2: transient auto-promote refs ───
  //
  // skipNextLoadRef tells the binding hook to skip its initial fetch
  // for the just-promoted conversation (server has zero messages; the
  // local in-memory chat is authoritative for the in-flight first
  // message).
  //
  // pendingTransientInputRef carries the EXACT submitted first prompt across
  // the null → set transition. A boolean is insufficient: conversationId
  // changes the engine's draft-storage key, whose rehydration can replace the
  // in-memory input with the new conversation's empty draft before the queued
  // send fires. The effect below restores this snapshot first, then sends it
  // through the now-bound engine.
  //
  // promotingInFlightRef guards against double-clicks during the brief
  // POST window so we don't kick off two concurrent createConversation
  // requests.
  const skipNextLoadRef = useRef(false);
  const pendingTransientInputRef = useRef<string | null>(null);
  const promotingInFlightRef = useRef(false);
  // Distinct useChat key per conversation so message arrays don't bleed
  // across tabs. Falls back to contentId for transient mode.
  const conversationKey = isScribe
    ? conversationId
      ? `scribe:conv:${conversationId}`
      : "scribe"
    : isWindow
    ? `chat-window:${draftScope ?? panelId}:${conversationId ?? "new"}`
    : conversationId
    ? `sidebar-chat:conv:${conversationId}`
    : contentId
    ? `sidebar-chat:${contentId}`
    : "sidebar-chat";

  // ─── Scribe surface state (SCRIBE-PLAN P6/P9) ───
  // The launch context, the rung, and the loaded connections live in the
  // scribe store (the sheet owns them); the resolved model is computed HERE
  // by the same resolver the picker renders from — one source of truth.
  const scribeLaunchedFrom = useScribeStore((s) => s.launchedFrom);
  const setScribeLaunchedFrom = useScribeStore((s) => s.setLaunchedFrom);
  const scribeRungId = useScribeStore((s) => s.rungId);
  const setScribeRung = useScribeStore((s) => s.setRung);
  const scribeOverrides = useScribeStore((s) => s.rungModelOverride);
  const scribeConnections = useScribeStore((s) => s.connections);
  const setScribeStreaming = useScribeStore((s) => s.setScribeStreaming);
  const scribeSessionBoundary = useScribeStore((s) => s.sessionBoundary);
  // Settings → AI → Scribe models: the user's rung assignments outrank the
  // catalog's automatic bucketing (read here AND in the picker — same resolver).
  const scribeRungConfig = useScribeRungModelsConfig();
  const scribeSelection = useMemo(
    () =>
      isScribe
        ? resolveScribeSelection(scribeConnections, scribeRungId, scribeOverrides, scribeRungConfig)
        : null,
    [isScribe, scribeConnections, scribeRungId, scribeOverrides, scribeRungConfig],
  );

  // Persist-on-finish for conversation-bound mode (ChatViewer-pattern).
  const persistRef = useRef<(payload?: PersistFinishPayload) => void>(() => {});
  // Edit/regenerate supersession — populated by the binding hook.
  const truncateRef = useRef<(clientId: string, inclusive: boolean) => Promise<void>>(
    async () => {},
  );
  // User context marks persistence — populated by the binding in bound mode.
  const marksRef = useRef<PersistMarks | null>(null);
  // Exact parts of the just-sent user turn (engine → binding) so
  // attachments persist reliably.
  const pendingUserPartsRef = useRef<UIMessage["parts"] | null>(null);

  // Selected custom-instruction context for this chat. Seeded from the
  // bound conversation's persisted value (below) and forwarded to the
  // engine so each turn carries it to the chat route.
  const [activeContextId, setActiveContextId] = useState<string | null>(null);

  // Hoisted above BOTH hooks: the binding (which loads history) mounts after
  // the engine (which reattaches to in-flight streams), so readiness has to
  // travel through the parent. The engine holds its resume until this is true.
  const [historyReady, setHistoryReady] = useState(false);

  // Applies a client-executed document edit and reports what ACTUALLY happened.
  // Populated below, once the orchestrator exists; the engine calls it from
  // onToolCall and returns `message` to the model verbatim.
  const editExecutorRef = useRef<
    ((request: ClientEditRequest) => Promise<ClientEditOutcome>) | null
  >(null);

  const {
    messages,
    status,
    stop,
    error,
    setMessages,
    addToolApprovalResponse,
    isActive,
    resumedStream,
    input,
    setInput,
    handleSend,
    attachments,
    addAttachmentFiles,
    removeAttachment,
    attachmentsUploading,
    supportsImageAttachments,
    editMessage,
    regenerateMessage,
    providerId,
    modelId,
    handleModelChange: handleSharedModelChange,
    modelPinned,
    setModelPinned,
    searchBackend,
    setSearchBackend,
    mentionResults,
    handleMentionSearch,
    handleResolveMention,
    notifyMentionInserted,
    folderGates,
    commandItems,
    activeCharter,
    activeQuest,
    attachCharter,
    detachCharter,
    outputTarget,
    setOutputTarget,
    promoteOutputTarget,
    followUps,
    dismissFollowUps,
    setScrollEl,
    showJumpToLatest,
    scrollToBottom,
    getMessageStamp,
    seedMessageStamps,
  } = useConversationEngine({
    // A side chat is opened ON something; its outputs belong to that
    // content, not to the conversation about it (owner, 2026-09-13).
    defaultOutputTargetMode: contentId ? "underContent" : undefined,
    conversationKey,
    contentId,
    conversationId,
    activeContextId,
    // Scribe (P1/P9/P6): policy flag, launch context, and the gateway
    // connection — on every body site (see the engine's param docs).
    scribe: isScribe,
    launchedFrom: isScribe ? scribeLaunchedFrom : null,
    scribeConnectionId: scribeSelection?.connectionId ?? null,
    scribeRung: scribeSelection?.rungId ?? null,
    scribeModel: scribeSelection
      ? { providerId: scribeSelection.providerId, modelId: scribeSelection.modelId }
      : null,
    localModel: windowModel,
    draftScope,
    initialInput,
    historyReady,
    editExecutorRef,
    onFinish: conversationId
      ? (event) => {
          // Forward the SDK's fresh assistant message so persistTurns
          // can read its metadata directly (bypasses React closure
          // staleness — the SDK mutates state.message.metadata just
          // before this fires, but our `messages` array may not have
          // flushed yet).
          const fresh = event.message
            ? {
                id: event.message.id,
                parts: event.message.parts,
                metadata: (event.message as { metadata?: unknown }).metadata,
              }
            : undefined;
          persistRef.current({ freshAssistant: fresh });
        }
      : undefined,
    truncateRef,
    pendingUserPartsRef,
  });

  // ─── Conversation binding (load + persist + auto-title + provider
  // memory) — shared with the full-page ChatViewer via this hook so both
  // surfaces operate on the SAME Conversation store. `persistRef` is the
  // ref the engine's onFinish closes over; the hook populates it.
  const {
    loadingInitial,
    savedTimes,
    conversationTitle,
    mirroring,
    stopMirrored,
    missing,
    initialActiveContextId,
    initialTargetFolder,
    initialTargetInherited,
    initialTargetLocation,
  } = useConversationBinding({
    conversationId: conversationId ?? null,
    messages,
    setMessages: setMessages as (messages: unknown) => void,
    getMessageStamp,
    seedMessageStamps,
    providerId,
    modelId,
    // Scribe: the rung fixes the model; never restore a session's gateway
    // stamp into the shared selection slot (see the binding's param doc).
    skipModelMemory: isScribe,
    onRestoreModel: isWindow ? restoreWindowModel : undefined,
    isActive,
    stop,
    persistRef,
    truncateRef,
    marksRef,
    pendingUserPartsRef,
    onTitleChanged,
    skipNextLoadRef,
    onHistoryReady: setHistoryReady,
  });

  // Another view of this chat is answering: this one shows it and waits.
  const busy = isActive || mirroring;

  const handleModelChange = useCallback(
    (nextProviderId: string, nextModelId: string) => {
      if (!isWindow) {
        handleSharedModelChange(nextProviderId, nextModelId);
        return;
      }
      setWindowModel({ providerId: nextProviderId, modelId: nextModelId });
      useAIChatStore.getState().rememberExplicitModel(nextProviderId, nextModelId);
    },
    [isWindow, handleSharedModelChange],
  );

  useEffect(() => {
    if (conversationId && conversationTitle) onConversationTitle?.(conversationTitle);
  }, [conversationId, conversationTitle, onConversationTitle]);
  useEffect(() => {
    if (conversationId && missing) onConversationMissing?.(conversationId);
  }, [conversationId, missing, onConversationMissing]);

  // "What the model sees" (CONTEXT-WINDOW-EDITOR-PLAN §7): marks for the
  // transcript chips plus the compact ledger inside the control panel.
  const { markStates, actions: markActions } = useContextMarks({
    messages,
    setMessages: setMessages as unknown as (updater: (prev: UIMessage[]) => UIMessage[]) => void,
    marksRef,
  });
  const liveFrom = useMemo(() => lastUserMessageIndex(messages), [messages]);

  // ─── Scribe's ledger page: margin times, and openers for an empty page ───
  const ledgerTimes = useLedgerTimes(isScribe ? messages : NO_MESSAGES, savedTimes);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const startWith = useCallback(
    (opener: string) => {
      setInput(opener);
      requestAnimationFrame(() => {
        const box = panelRef.current?.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]');
        if (!box) return;
        box.focus();
        window.getSelection()?.selectAllChildren(box);
        window.getSelection()?.collapseToEnd();
      });
    },
    [setInput],
  );
  const activeVendor = vendorOf(providerId, modelId);

  // ─── Scribe: the rung IS the model (P6) ───
  // The resolved rung reaches the engine as `scribeModel`, bypassing the
  // shared session selection (`useModelSelection` → ai-chat-store) that
  // every other chat panel reads — one global slot, so writing the gateway
  // model there would hand it to a sidebar chat open beside the sheet. The
  // model stays pinned so a charter phase directive can never outrank the
  // rung.
  useEffect(() => {
    if (!isScribe || !scribeSelection || modelPinned) return;
    setModelPinned(true);
  }, [isScribe, scribeSelection, modelPinned, setModelPinned]);

  // The launcher's badge: Scribe keeps working while the sheet is closed.
  useEffect(() => {
    if (!isScribe) return;
    setScribeStreaming(isActive);
    return () => setScribeStreaming(false);
  }, [isScribe, isActive, setScribeStreaming]);

  // Unread signal. The rail drops this panel when another tab is picked, which
  // cuts a reply that is still arriving off from view — the easiest way to lose
  // track of a Folder Studio run. Looking at a chat clears its flag; leaving it
  // mid-reply sets the flag, and the rail wears a dot until it is looked at
  // again. The cleanup also runs when the rail switches to another conversation.
  // A chat still on screen elsewhere (a block in a note) was not left: the
  // binding above has already dropped this view, so any view counted is another.
  const turnRunningRef = useRef(isActive);
  useEffect(() => {
    turnRunningRef.current = isActive;
  }, [isActive]);
  useEffect(() => {
    if (isScribe || !conversationId) return;
    const { markRead, markUnread } = useChatUnreadStore.getState();
    markRead(conversationId);
    return () => {
      if (turnRunningRef.current && viewCount(conversationId) === 0) markUnread(conversationId);
    };
  }, [isScribe, conversationId]);

  // Seed the local context selection from the bound conversation whenever
  // it (re)loads. Transient mode resolves to null. User changes after load
  // are owned by `handleContextChange` below.
  useEffect(() => {
    setActiveContextId(initialActiveContextId);
  }, [initialActiveContextId]);

  // Target folder (AI v3 core S3): seed from the bound conversation; user
  // changes persist via PATCH (owner+is-folder validated server-side).
  // Browser side panel gets target persistence the app doesn't need.
  const chatPathname = usePathname();
  const isPanelEmbed = chatPathname?.startsWith("/embed/panel") ?? false;

  const [targetFolder, setTargetFolder] = useState<{
    id: string;
    title: string | null;
  } | null>(null);
  const [targetInherited, setTargetInherited] = useState(false);

  // Location fallback (v3 ship fix, 2026-07-18): the service can only
  // infer location for content-bound (full-page) conversations — sidebar
  // chats have no archived chat node, and just-created conversations skip
  // the initial load entirely, so new chats showed BLANK targets. "Chats
  // serve their location": derive it from the open content — a folder is
  // its own location, anything else locates to its parent. Keyed on
  // contentId, so moving the chat/content re-derives it naturally.
  const [locationFallback, setLocationFallback] = useState<{
    id: string;
    title: string | null;
  } | null>(null);
  // The rooted content's OWN title (the location above is its folder).
  // Names the "Under <file>" / "Beside <file>" output options.
  const [originTitle, setOriginTitle] = useState<string | null>(null);
  useEffect(() => {
    setLocationFallback(null);
    setOriginTitle(null);
    if (!contentId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/content/content/${encodeURIComponent(contentId)}`,
          { credentials: "include" },
        );
        if (!res.ok || cancelled) return;
        const body = (await res.json()) as {
          data?: {
            contentType?: string;
            title?: string | null;
            parentId?: string | null;
          };
        };
        const node = body?.data;
        if (!node || cancelled) return;
        setOriginTitle(node.title ?? null);
        if (node.contentType === "folder") {
          setLocationFallback({ id: contentId, title: node.title ?? null });
          return;
        }
        if (!node.parentId) return;
        const parentRes = await fetch(
          `/api/content/content/${encodeURIComponent(node.parentId)}`,
          { credentials: "include" },
        );
        if (!parentRes.ok || cancelled) return;
        const parentBody = (await parentRes.json()) as {
          data?: { title?: string | null };
        };
        if (cancelled) return;
        setLocationFallback({
          id: node.parentId,
          title: parentBody?.data?.title ?? null,
        });
      } catch {
        // Best-effort — an unresolved location just leaves the chip
        // untargeted; the server route has its own fallback for tools.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contentId]);

  const effectiveLocation = initialTargetLocation ?? locationFallback;
  useEffect(() => {
    const seed = deriveTargetSeed({
      explicit: initialTargetFolder,
      explicitInherited: initialTargetInherited,
      location: effectiveLocation,
    });
    if (seed.target) {
      setTargetFolder(seed.target);
      setTargetInherited(seed.inherited);
    } else if (isPanelEmbed) {
      // Browser panel: no conversation and nothing to inherit from, so fall
      // back to the last target the user picked here. Browser chats aren't
      // rooted in content the way app chats are — the panel's remembered
      // target is what makes them placeful.
      const remembered = readRememberedPanelTarget();
      setTargetFolder(remembered);
      setTargetInherited(false);
    } else {
      setTargetFolder(null);
      setTargetInherited(false);
    }
  }, [initialTargetFolder, initialTargetInherited, effectiveLocation, isPanelEmbed]);
  const handleTargetChange = useCallback(
    (next: { id: string; title: string | null } | null) => {
      // Browser panel only: remember the pick so the next chat opened in the
      // side panel starts already targeted. The app's own chats keep deriving
      // their target from the content they're rooted to.
      if (isPanelEmbed) {
        try {
          if (next) {
            localStorage.setItem(PANEL_TARGET_KEY, JSON.stringify(next));
          } else {
            localStorage.removeItem(PANEL_TARGET_KEY);
          }
        } catch {
          // Storage unavailable in a partitioned iframe — selection still
          // applies for this session.
        }
      }
      // Explicit pick overrides inheritance; clearing an override falls
      // back to the location-inferred target (chats serve their location).
      if (next) {
        setTargetFolder(next);
        setTargetInherited(false);
      } else {
        // Clearing returns to the chat's location when it has one.
        setTargetFolder(effectiveLocation);
        setTargetInherited(Boolean(effectiveLocation));
      }
      if (!conversationId) return;
      void fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ targetFolderId: next?.id ?? null }),
      }).catch(() => {});
    },
    [conversationId, effectiveLocation, isPanelEmbed],
  );

  // Change handler: update local state immediately (drives the engine body)
  // and, when bound, persist the choice to the conversation so reopening it
  // restores the context. Fire-and-forget — a failed write only loses
  // persistence, not the active selection for this session.
  const handleContextChange = useCallback(
    (id: string | null) => {
      setActiveContextId(id);
      if (!conversationId) return;
      void fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ activeContextId: id }),
      }).catch(() => {});
    },
    [conversationId],
  );

  // ─── Stage 2: wrap handleSend for transient auto-promote ───
  //
  // When the panel is in transient mode AND the parent opted in via
  // onTransientPromoted, the first send triggers a conversation create
  // BEFORE the message goes out. We queue the user's text in
  // pendingTransientInputRef, fire the callback so the parent updates
  // activeId, and let the useEffect below resend through the bound
  // engine once conversationId flips from null → set.
  const wrappedHandleSend = useCallback(() => {
    if (
      !conversationId &&
      onTransientPromoted &&
      !promotingInFlightRef.current &&
      // An attachment alone is a message too; sent unbound it was never saved.
      (input.trim().length > 0 || attachments.some((a) => a.status === "ready"))
    ) {
      // Snapshot at submission time. Do not rely on `input` surviving the
      // transient → conversation draft-key transition.
      pendingTransientInputRef.current = input;
      promotingInFlightRef.current = true;
      void (async () => {
        try {
          const res = await fetch("/api/conversations", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...(contentId
                ? {
                    snapshotContentNodeIds: [contentId],
                    // WS6: the content this side chat was started FROM — the
                    // server materializes the chat as a referenced node nested
                    // under it (so it appears in the tree and owns its outputs).
                    originContentNodeId: contentId,
                  }
                : {}),
              // Carry a target chosen before the conversation existed
              // (the chip is now usable in transient chats) so the very
              // first turn already files its outputs in the right place.
              ...(targetFolder && !targetInherited
                ? { targetFolderId: targetFolder.id }
                : {}),
            }),
          });
          if (!res.ok) throw new Error("Couldn't save the chat");
          const body = (await res.json()) as { data?: { id?: string } };
          const newId = body?.data?.id;
          if (!newId) throw new Error("Server didn't return a conversation id");
          // Explicitly carry the transient selection into the new
          // conversation before rebinding. The engine owns both sides of this
          // transfer, so a storage read cannot reset the visible chip while
          // promotion is in flight; storage remains the remount fallback.
          promoteOutputTarget(newId);
          // Seed the destination draft BEFORE rebinding. The conversation
          // engine hydrates per-key drafts on conversationId changes; without
          // this, that valid hydration replaces the submitted transient text
          // with an empty string and the queued first turn disappears.
          try {
            const queuedInput = pendingTransientInputRef.current;
            if (queuedInput !== null) {
              window.localStorage.setItem(
                `dg:chat-draft:conv:${newId}`,
                queuedInput,
              );
            }
            const unsentKey = chatDraftKey({ draftScope, contentId });
            if (unsentKey) window.localStorage.removeItem(unsentKey);
          } catch {
            // The in-memory snapshot below remains authoritative.
          }
          // The skip flag prevents the binding hook from fetching the
          // (empty) just-created conversation and wiping our in-flight
          // input. pendingTransientInputRef tells the resend effect to restore
          // and send the exact submitted prompt once conversationId catches up.
          skipNextLoadRef.current = true;
          onTransientPromoted(newId);
          // WS6: creating the conversation materialized a referenced chat node
          // under the origin content — refresh the tree so it appears.
          window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
        } catch (err) {
          // Promote failed — fall back to sending transient so the user
          // doesn't lose their message. The chat won't persist this
          // turn, but at least they get a response.
          pendingTransientInputRef.current = null;
          toast.error(
            err instanceof Error
              ? `${err.message} — sending as scratch chat`
              : "Couldn't save the chat — sending as scratch chat",
          );
          handleSend();
        } finally {
          promotingInFlightRef.current = false;
        }
      })();
      return;
    }
    handleSend();
    // targetFolder/targetInherited are real deps: a stale closure would create
    // the conversation without a target the user picked before sending.
  }, [
    conversationId,
    onTransientPromoted,
    contentId,
    draftScope,
    input,
    attachments,
    handleSend,
    targetFolder,
    targetInherited,
    promoteOutputTarget,
  ]);

  // Restore, then send, the queued first prompt once conversationId catches
  // up. This is deliberately a two-render state machine when draft hydration
  // cleared the input: first restore the snapshot, then invoke the newly-bound
  // handleSend closure. The ref is consumed before sending to prevent repeats.
  useEffect(() => {
    const queuedInput = pendingTransientInputRef.current;
    if (!conversationId || queuedInput === null) return;
    if (input !== queuedInput) {
      setInput(queuedInput);
      return;
    }
    pendingTransientInputRef.current = null;
    handleSend();
  }, [conversationId, input, setInput, handleSend]);

  // ─── AI Edit Orchestrator ───
  const isAiEditing = useEditorInstanceStore((s) =>
    s.isAiEditingFor(contentId)
  );

  const orchestratorRef = useRef<AiEditOrchestrator | null>(null);
  const contentIdRef = useRef(contentId);
  useEffect(() => {
    contentIdRef.current = contentId;
  }, [contentId]);

  // Revert snapshots — keyed by toolCallId, holds the document state before each edit.
  // Ref for the map (stable read in the revert callback) + state for the Set of IDs
  // (drives ChatMessage re-renders so the undo button appears as edits complete).
  const revertSnapshotsRef = useRef<Map<string, { snapshot: JSONContent; action: string }>>(new Map());
  const [revertableToolIds, setRevertableToolIds] = useState<ReadonlySet<string>>(new Set());

  const revertEdit = useCallback((toolCallId: string) => {
    const entry = revertSnapshotsRef.current.get(toolCallId);
    if (!entry) return;
    const editor = useEditorInstanceStore.getState().getEditor(contentIdRef.current);
    if (!editor) {
      toast.error("Editor not available — open the document and try again.");
      return;
    }
    editor.commands.setContent(entry.snapshot);
    toast.success("Reverted to before this edit");
  }, []);

  // Create orchestrator on mount, destroy on unmount
  useEffect(() => {
    const orchestrator = new AiEditOrchestrator(
      () => useEditorInstanceStore.getState().getEditor(contentIdRef.current),
      {
        onStateChange: (editing) => {
          if (contentIdRef.current) {
            useEditorInstanceStore
              .getState()
              .setAiEditing(contentIdRef.current, editing);
          }
        },
        onEditResult: (result) => {
          if (!result.success && result.error) {
            toast.error(result.error);
          }
          if (result.success && result.snapshot && result.toolCallId) {
            revertSnapshotsRef.current.set(result.toolCallId, {
              snapshot: result.snapshot,
              action: result.action,
            });
            setRevertableToolIds(new Set(revertSnapshotsRef.current.keys()));
          }
        },
      }
    );
    orchestratorRef.current = orchestrator;

    return () => {
      orchestrator.destroy();
      orchestratorRef.current = null;
    };
  }, []);

  // ─── Client-executed document edits ───────────────────────────────────────
  //
  // `apply_diff` runs here rather than on the server, so validation happens in the
  // same representation as application: the live ProseMirror document's rendered
  // text. The server version validated against `tiptapToMarkdown` output, which for
  // any block falling back to verbatim HTML contains markup (`<p xmlns=…>`) that
  // cannot exist in the document's text — it approved matches the client could
  // never find, then reported success anyway.
  useEffect(() => {
    // Read off-store rather than subscribing: the executor runs inside a tool call,
    // not a render, so a live read is both correct and cheaper than a subscription.
    const documentTitle = (): string => {
      const id = contentIdRef.current;
      if (!id) return "the document";
      return (
        useContentStore.getState().tabs[`tab:${id}`]?.title ?? "the document"
      );
    };

    editExecutorRef.current = async (request) => {
      const orchestrator = orchestratorRef.current;
      const editor = useEditorInstanceStore
        .getState()
        .getEditor(contentIdRef.current);

      if (!editor || !orchestrator) {
        return {
          applied: false,
          message:
            "The document is not open in an editor right now, so nothing was read or changed. Ask the user to open it, or use update_note to write to it directly.",
        };
      }

      // A truthful write receipt, shaped as a note payload so the existing chip
      // and content-refresh path pick it up. Only emitted AFTER the orchestrator
      // reports the edit actually landed.
      const writeReceipt = (editMode: string): string =>
        JSON.stringify({
          __notePayload: true,
          kind: "updated",
          contentId: contentIdRef.current,
          title: documentTitle(),
          editMode,
          applied: true,
        });

      // ─── list_document_outline ──────────────────────────────────────────
      // A read, not an edit: it never touches the orchestrator queue. Handles
      // are derived here, from the live document, so they describe the same
      // representation apply_diff will resolve them against.
      if (request.type === "list_document_outline") {
        return {
          // `applied` means "the document changed". A read never changes it.
          applied: false,
          message: formatOutline(buildOutline(editor.state.doc)),
        };
      }

      // ─── append_to_document ─────────────────────────────────────────────
      // No address to validate — the insertion point is read at apply time.
      if (request.type === "append_to_document") {
        const appendResult = await orchestrator.applyAndWait({
          __editPayload: true,
          type: "append_to_document",
          markdown: request.markdown,
          documentTitle: documentTitle(),
          action: `Appended "${request.markdown.slice(0, 50)}"`,
          toolCallId: request.toolCallId,
        });

        if (!appendResult.success) {
          return {
            applied: false,
            message: `Nothing was appended: ${appendResult.error ?? "unknown error"}.`,
          };
        }
        return { applied: true, message: writeReceipt("append_to_document") };
      }

      // ─── apply_diff ─────────────────────────────────────────────────────
      // Resolve the optional block scope first. A stale handle is refused here
      // rather than silently widened to a whole-document search, which would
      // reintroduce the wrong-target edit the handle exists to prevent.
      let range: SearchRange | undefined;
      if (request.handle) {
        const resolved = resolveHandle(editor.state.doc, request.handle);
        if (!resolved.ok) {
          return {
            applied: false,
            message: handleMissMessage(request.handle, resolved.reason),
          };
        }
        range = { from: resolved.entry.from, to: resolved.entry.to };
      }

      // Pre-check in the SAME representation the orchestrator searches, so the
      // model gets a specific reason plus the text it should have quoted.
      const found = findTextInDoc(editor.state.doc, request.before, range);
      if (!found || "count" in found) {
        const doc = editor.state.doc;
        let reason: string;

        if (found && "count" in found) {
          // Quote each match with its containing block handle, so the model can
          // pick one instead of guessing at a longer unique passage.
          const outline = buildOutline(doc);
          const options = found.matches
            .map((m, i) => {
              const owner = outline.find((e) => m.from >= e.from && m.from < e.to);
              // Visible text only — private (commented-out) content next to
              // a match must not ride along into the model's context.
              const context = visibleTextBetween(
                doc,
                Math.max(0, m.from - 40),
                Math.min(doc.content.size, m.to + 40),
                " ",
              ).trim();
              return `  ${i + 1}. ${owner ? owner.handle : "?"} — …${context}…`;
            })
            .join("\n");
          reason = `Found ${found.count} occurrences of that text, so the target is ambiguous. Re-run apply_diff with the \`handle\` of the block you mean:\n${options}`;
        } else {
          reason = request.handle
            ? `That exact text does not appear in block ${request.handle}. Call list_document_outline again to see what that block currently contains.`
            : `That exact text does not appear in the document. NOTE: matching is against the document's rendered text — markdown syntax (#, **, -) and any HTML markup you saw are not part of it.\n\nThe document currently reads:\n"""\n${visibleTextBetween(doc, 0, Math.min(doc.content.size, 4000), "\n")}\n"""`;
        }

        return { applied: false, message: `Edit NOT applied. ${reason}` };
      }

      const action =
        request.after === ""
          ? `Deleted "${request.before.slice(0, 50)}"`
          : `Replaced "${request.before.slice(0, 50)}" → "${request.after.slice(0, 50)}"`;

      const result = await orchestrator.applyAndWait({
        __editPayload: true,
        type: "apply_diff",
        before: request.before,
        after: request.after,
        ...(request.handle ? { handle: request.handle } : {}),
        documentTitle: documentTitle(),
        action,
        toolCallId: request.toolCallId,
      });

      if (!result.success) {
        return {
          applied: false,
          message: `Edit NOT applied: ${result.error ?? "unknown error"}. Re-read the document before trying again.`,
        };
      }

      return { applied: true, message: writeReceipt("apply_diff") };
    };
    return () => {
      editExecutorRef.current = null;
    };
  }, []);

  // Intercept tool results for edit payloads.
  // AI SDK v6: tool results appear as DynamicToolUIPart with type 'dynamic-tool',
  // state 'output-available', and output containing the tool's return value.
  const processedToolIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!orchestratorRef.current) return;

    for (const message of messages) {
      if (message.role !== "assistant") continue;

      for (const part of message.parts) {
        // DynamicToolUIPart: type='dynamic-tool', toolCallId, state, output
        if (
          "toolCallId" in part &&
          "state" in part &&
          (part as { state: string }).state === "output-available" &&
          "output" in part
        ) {
          const toolPart = part as { toolCallId: string; output: unknown };
          const outputStr = typeof toolPart.output === "string"
            ? toolPart.output
            : null;

          if (
            outputStr &&
            !processedToolIdsRef.current.has(toolPart.toolCallId)
          ) {
            const payload = parseEditPayload(outputStr);
            if (payload) {
              processedToolIdsRef.current.add(toolPart.toolCallId);
              orchestratorRef.current.enqueue({ ...payload, toolCallId: toolPart.toolCallId });
            }
          }
        }
      }
    }
  }, [messages]);

  // Undo-chip parity for write tools (AI collab write path, D10).
  //
  // Orchestrator edits register their pre-edit snapshot via onEditResult above. A
  // write applied server-side through the collaborative document never reaches the
  // orchestrator, so before this it had no Undo chip — and once those writes became
  // VISIBLE (they used to be masked by the open editor) the missing affordance
  // became conspicuous. The snapshot rides in the tool output under
  // REVERT_SNAPSHOT_KEY and is stripped from the wire and from persistence, so it
  // exists only here, in memory, exactly like the orchestrator's.
  //
  // Functional setState + a ref-tracked seen-set keeps this effect idempotent and
  // lets it bail out (returns prev) when there is nothing new to register.
  const registeredSnapshotIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let added = false;
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      for (const part of message.parts) {
        if (
          !("toolCallId" in part) ||
          !("state" in part) ||
          (part as { state: string }).state !== "output-available" ||
          !("output" in part)
        ) {
          continue;
        }
        const toolPart = part as { toolCallId: string; output: unknown };
        if (typeof toolPart.output !== "string") continue;
        if (registeredSnapshotIdsRef.current.has(toolPart.toolCallId)) continue;
        if (!toolPart.output.includes(REVERT_SNAPSHOT_KEY)) continue;

        try {
          const parsed = JSON.parse(toolPart.output) as Record<string, unknown>;
          const snapshot = parsed[REVERT_SNAPSHOT_KEY];
          if (!snapshot || typeof snapshot !== "object") continue;
          registeredSnapshotIdsRef.current.add(toolPart.toolCallId);
          revertSnapshotsRef.current.set(toolPart.toolCallId, {
            snapshot: snapshot as JSONContent,
            action:
              typeof parsed.editMode === "string"
                ? `${parsed.editMode} note`
                : "update note",
          });
          added = true;
        } catch {
          /* not JSON — nothing to register */
        }
      }
    }
    if (added) {
      setRevertableToolIds(new Set(revertSnapshotsRef.current.keys()));
    }
  }, [messages]);

  // Reset chat when switching content nodes
  const prevContentIdRef = useRef(contentId);
  useEffect(() => {
    if (contentId !== prevContentIdRef.current) {
      prevContentIdRef.current = contentId;
      // Abort any in-progress AI edits when switching documents
      orchestratorRef.current?.abort();
      processedToolIdsRef.current.clear();
      setMessages([]);
      setInput("");
    }
  }, [contentId, setMessages, setInput]);

  // Flashcard "Ask for next batch" affordance. The CardProposalList
  // dispatches this event when the model truncated to the per-batch
  // limit; we pre-fill the chat input so the user can review the
  // request (and edit it) before sending. Deliberate model-loop-back
  // pattern for batch pagination — the only place in the flashcard
  // flow that a card button feeds back into the model.
  useEffect(() => {
    function handleNextBatch(e: Event) {
      if (!ownsCardEvent()) return;
      const detail = (e as CustomEvent).detail as
        | { deckPath?: string; batchLimit?: number }
        | undefined;
      const deckPath = detail?.deckPath ?? "this deck";
      const batchLimit = detail?.batchLimit ?? 10;
      setInput(
        `Propose the next ${batchLimit} cards for ${deckPath}.`,
      );
    }
    window.addEventListener("flashcard-request-next-batch", handleNextBatch);
    return () =>
      window.removeEventListener(
        "flashcard-request-next-batch",
        handleNextBatch,
      );
  }, [setInput, ownsCardEvent]);

  // Proposal cards' "Modify" button (2026-09-15). Same deliberate loop-back
  // as above: the card withdraws itself and we PRE-FILL the composer rather
  // than submitting, because the useful part is the user saying what should
  // change. Re-proposing was never blocked server-side — what was missing
  // was an exit for the superseded card, so two live Apply buttons cannot
  // coexist in the transcript.
  useEffect(() => {
    function handleRevise(e: Event) {
      if (!ownsCardEvent()) return;
      const detail = (e as CustomEvent).detail as
        | { prompt?: string }
        | undefined;
      if (detail?.prompt) setInput(detail.prompt);
    }
    window.addEventListener(PROPOSAL_REVISE_EVENT, handleRevise);
    return () =>
      window.removeEventListener(PROPOSAL_REVISE_EVENT, handleRevise);
  }, [setInput, ownsCardEvent]);

  // Trash button semantics:
  //   - Transient mode (no conversationId): clear local messages
  //   - Conversation-bound: delete the Conversation entirely and let
  //     the parent (MultiConversationSidebar) refresh its tab list
  const handleClearOrDelete = useCallback(async () => {
    if (conversationId && onDeleteConversation) {
      await onDeleteConversation(conversationId);
      // WS6: deleting a side chat also retires its materialized tree node +
      // owned outputs (server-side) — refresh so they disappear immediately.
      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      return;
    }
    setMessages([]);
  }, [conversationId, onDeleteConversation, setMessages]);

  // Branch: fork the conversation up to a message, then let the parent
  // activate the new tab.
  const handleBranch = useCallback(
    async (messageId: string) => {
      if (!conversationId) return;
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/fork`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uptoMessageId: messageId }),
          },
        );
        if (!res.ok) throw new Error("Branch failed");
        const body = await res.json();
        const newId: string | undefined = body?.data?.conversationId;
        if (newId) {
          toast.success("Branched into a new chat");
          onForked?.(newId);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Branch failed");
      }
    },
    [conversationId, onForked],
  );

  // Open this chat in the full-page viewer: ensure a backing content node
  // exists, then soft-navigate to it.
  const handleOpenInPage = useCallback(async () => {
    if (!conversationId) return;
    try {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/open-in-page`,
        { method: "POST", credentials: "include" },
      );
      if (!res.ok) throw new Error("Could not open in full view");
      const body = await res.json();
      const nodeId: string | undefined = body?.data?.contentNodeId;
      if (nodeId) {
        useContentStore.getState().setSelectedContentId(nodeId);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open in full view");
    }
  }, [conversationId]);

  // Copy a durable link to this chat: ensure the backing content node
  // exists (same endpoint the full-view button uses), then copy its
  // ?content= URL — WITHOUT navigating. The link reopens the chat in the
  // full-page viewer.
  //
  // Why the write is handed a PROMISE: the first click used to fail and the
  // second succeed (owner report, 2026-09-26). A clipboard write must happen
  // inside the click's user activation; on the first click the ensure-node
  // POST is slow (it creates the node) and the activation has expired by the
  // time `writeText` runs, so the browser refuses. On the second click the
  // POST is a fast no-op and the write squeaks in. `ClipboardItem` accepts a
  // pending value, which keeps the write synchronous with the gesture; the
  // resolved node id is also cached so later clicks skip the round trip.
  const chatLinkNodeIdRef = useRef<{ conversationId: string; nodeId: string } | null>(null);
  const handleCopyChatLink = useCallback(async () => {
    if (!conversationId) return;
    const resolveLink = async (): Promise<string> => {
      const cached = chatLinkNodeIdRef.current;
      let nodeId = cached?.conversationId === conversationId ? cached.nodeId : undefined;
      if (!nodeId) {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/open-in-page`,
          { method: "POST", credentials: "include" },
        );
        if (!res.ok) throw new Error("Could not create the chat link");
        const body = await res.json();
        nodeId = (body?.data?.contentNodeId as string | undefined) ?? undefined;
        if (!nodeId) throw new Error("Could not create the chat link");
        chatLinkNodeIdRef.current = { conversationId, nodeId };
      }
      return `${window.location.origin}/content?content=${encodeURIComponent(nodeId)}`;
    };
    try {
      if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
        const pending = resolveLink().then((link) => new Blob([link], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": pending })]);
      } else {
        await navigator.clipboard.writeText(await resolveLink());
      }
      toast.success("Chat link copied");
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not copy the chat link",
      );
    }
  }, [conversationId]);

  const hasMessages = messages.length > 0;

  // Model-switch dividers (AI 3.4): derived from the server's per-turn route
  // stamp via the SHARED domain walk (one implementation for both surfaces).
  const messageRouteDecorations = useMemo(
    () => computeModelRouteDecorations(messages),
    [messages],
  );
  // P4c: the active iteration run's fold boundary — parts before it render
  // collapsed, mirroring exactly what the model-facing assembly stubs.
  // Which message last carried a proposal of each kind. An older unapplied
  // card demotes when a newer one arrives (see use-proposal-revision) —
  // the net under the typed-reply path, where the user asks for changes in
  // prose instead of clicking Modify and nothing withdraws on its own.
  const latestProposalIndex = useMemo(
    () => latestProposalIndexByKind(messages),
    [messages]
  );

  // What already exists on the SERVER, so a card cannot offer to create a
  // database that is already there. Fetched only when this conversation
  // actually contains a database proposal — most chats never do.
  const hasDatabaseProposal =
    latestProposalIndex.linkedDatabases !== undefined ||
    latestProposalIndex.outputDatabase !== undefined;
  const existingDatabases = useExistingDatabases(hasDatabaseProposal);

  // Perception / read parts the model no longer sees render collapsed —
  // the same map the model-facing assembly stubs from.
  const perceptionFolds = useMemo(
    () => perceptionFoldStates(messages),
    [messages],
  );
  // Bulk database reads: folded / pinned per lifetime — the same predicate
  // the model-facing assembly applies (AI-BULK-ROW-READING-PLAN §4.6).
  const bulkReadFolds = useMemo(() => bulkReadFoldStates(messages), [messages]);
  // Repeated tool parts: computed on the FOLDED shape, as the route does, so
  // a part the folds already stubbed is never double-labelled here.
  const duplicateFolds = useMemo(
    () =>
      duplicatePartStates(
        supersedeBulkReads(supersedePerceptionHistory(messages)),
      ),
    [messages],
  );
  // P3 owner ask: cumulative session usage for the avatar popover — each
  // turn's numbers read in context of the whole chat.
  const sessionUsage = useMemo(
    () => aggregateSessionUsage(messages),
    [messages],
  );
  // Any user message carrying a charter attachment — powers the proposal
  // card's pre-approval "no charter attached" warning.
  const charterAttached = useMemo(
    () =>
      messages.some(
        (m) =>
          m.role === "user" &&
          (m.parts ?? []).some(
            (p) => (p as { type?: string }).type === "data-charter",
          ),
      ),
    [messages],
  );

  // Surface follows the *active* provider — selecting OpenAI tints
  // immediately even if previous messages were from Claude. Per-message
  // stamps drive bubble identity; the Mixed chip surfaces actual
  // conversation contributors. This split keeps the picker reactive.
  const mixed = detectMixedProvider(
    messages.map((m) => ({
      role: m.role,
      providerId: getMessageStamp(m.id, { providerId, modelId }).providerId,
    })),
  );
  if (!contentId && !isScribe) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center">
        <div className="text-sm text-ink-muted">
          Select content to start an AI chat
        </div>
      </div>
    );
  }

  // The provider surface gradient lives on the MultiConversationSidebar
  // wrapper (so the tab strip and chat content share one painted
  // surface). This root paints transparent and inherits the wrapper's bg.
  return (
    <div
      ref={panelRef}
      // Capture, so a card's own click handler already finds this panel named.
      // React events bubble through portals, so popovers count too.
      onPointerDownCapture={touchPanel}
      onKeyDownCapture={touchPanel}
      className={cn("flex h-full flex-col", isScribe && ledgerStyles.page)}
    >
      {/* Header — shows active provider/model. Save button removed:
          chats auto-save to the bound Conversation. Delete is protected
          by a two-step confirm. */}
      {/* flex-wrap: in a narrow sidechat the target chips overlapped the
          window controls into an unreadable pile (owner report,
          2026-08-28) — they now break onto a second row instead. */}
      {!isScribe && !isWindow && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-1 border-b border-hairline px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 gap-y-1">
            <HeaderTitle providerId={providerId} modelId={modelId} />
            {/* AI 3.8 (owner): the target chips moved into the ChatControlPanel
                wholesale — duplicating them here as header affordances was
                retired with the rail condensation. */}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {conversationId && !isScribe && (
              <button
                onClick={() => void handleCopyChatLink()}
                title="Copy link to this chat"
                className="rounded p-1.5 text-ink-muted hover:bg-wash-1 hover:text-ink transition-colors"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
            )}
            {conversationId && !isScribe && (
              <button
                onClick={() => void handleOpenInPage()}
                title="Open in full view"
                className="rounded p-1.5 text-ink-muted hover:bg-wash-1 hover:text-ink transition-colors"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            {hasMessages && (
              <>
                <DeleteWithConfirm
                  onConfirm={() => void handleClearOrDelete()}
                  destructive={Boolean(conversationId && onDeleteConversation)}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Error banner — parses the structured chat-route error JSON
          (raw blob otherwise; AI SDK passes the body through verbatim)
          and surfaces a CTA when the cause is missing BYOK setup. */}
      {error && <ChatErrorBanner message={error.message} />}

      {/* AI editing indicator */}
      {isAiEditing && (
        <div className="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs text-blue-300">
          <Pencil className="h-3.5 w-3.5 shrink-0 animate-pulse" />
          <span>AI is editing the document...</span>
        </div>
      )}

      {/* Messages — loading state takes precedence so the user can't
          accidentally type into a fresh useChat session that's about to
          be overwritten by the historical load. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={setScrollEl} className="scrollbar-hide flex-1 overflow-y-auto">
        {loadingInitial ? (
          isScribe ? (
            <p role="status" className={cn(ledgerStyles.serif, "flex h-full items-center justify-center italic text-ink-muted")}>
              Opening your session…
            </p>
          ) : (
            <LoadingMessages />
          )
        ) : hasMessages ? (
          <div className="space-y-1 py-2">
            {messages.map((message, i) => {
              const stamp = getMessageStamp(message.id, { providerId, modelId });
              const deco = messageRouteDecorations[message.id];
              return (
                <div key={message.id}>
                  {deco?.kind === "divider" && deco.route && !isScribe ? (
                    <ModelSwitchDivider
                      route={deco.route}
                      notices={deco.notices}
                    />
                  ) : deco?.kind === "notices" || (isScribe && deco?.notices) ? (
                    <ModelRouteNotices notices={deco.notices} />
                  ) : null}
                {message.role === "user" && readContextMarks(message).lineAbove && (
                  <ContextLineDivider onClear={() => markActions.setLine(null)} />
                )}
                <ChatMessage
                  ledger={isScribe}
                  timeLabel={isScribe && message.role === "user" ? ledgerTimes[message.id] : undefined}
                  message={message}
                  messageIndex={i}
                  perceptionFolds={perceptionFolds}
                  duplicateFolds={duplicateFolds}
                  userMarks={markStates}
                  markable={!busy && liveFrom >= 0 && i < liveFrom}
                  vendorId={vendorOf(stamp.providerId, stamp.modelId)}
                  onTogglePartMark={markActions.togglePart}
                  onDropExchange={markActions.dropExchange}
                  onSetLine={markActions.setLine}
                  lineAbove={message.role === "user" && readContextMarks(message).lineAbove === true}
                  latestProposalIndex={latestProposalIndex}
                  existingDatabases={existingDatabases}
                  bulkReadFolds={bulkReadFolds}
                  sessionUsage={sessionUsage}
                  charterAttached={charterAttached}
                  providerId={stamp.providerId}
                  modelId={stamp.modelId}
                  isStreaming={
                    busy &&
                    i === messages.length - 1 &&
                    message.role === "assistant"
                  }
                  resumedStream={resumedStream}
                  onEdit={(id, text) => void editMessage(id, text)}
                  onRegenerate={(id) => void regenerateMessage(id)}
                  onBranch={isScribe ? undefined : (id) => void handleBranch(id)}
                  actionsDisabled={busy}
                  outputTarget={outputTarget}
                  conversationId={conversationId}
                  contentId={contentId}
                  onRevertEdit={revertEdit}
                  onToolApprovalResponse={(opts) =>
                    void addToolApprovalResponse(opts)
                  }
                  approvalActionable={
                    !mirroring &&
                    i === messages.length - 1 &&
                    message.role === "assistant"
                  }
                  revertableToolIds={revertableToolIds}
                />
                </div>
              );
            })}
            {/* Sent, and no reply has started yet. */}
            {isScribe && status === "submitted" && messages[messages.length - 1]?.role === "user" && (
              <LedgerRow>
                <ScribeWorking />
              </LedgerRow>
            )}
          </div>
        ) : isScribe ? (
          <ScribeEmptyState onStart={startWith} />
        ) : (
          <EmptyState />
        )}
      </div>
      {showJumpToLatest && (
        <button
          type="button"
          onClick={scrollToBottom}
          className={cn(
            "absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] shadow-lg backdrop-blur transition-colors",
            isScribe
              ? "surface-raised border-edge"
              : "border-black/15 bg-white/90 text-gray-700 hover:bg-black/[0.06] dark:border-white/15 dark:bg-[#1a1a1a]/90 dark:text-gray-200 dark:hover:bg-white/10",
          )}
        >
          <ChevronDown className="h-3 w-3" /> Jump to latest
        </button>
      )}
      {/* Suggested follow-ups ✨ — anchored inside THIS relative container
          (same proven positioning as Jump-to-latest above); the popover
          portals viewport-clamped via useAnchoredMenu. Dismiss is a session
          verdict: one × silences the rest of this chat session. */}
      <FollowUpsStrip
        followUps={followUps}
        onPick={(text) => setInput(text)}
        onDismiss={dismissFollowUps}
      />
      </div>

      {/* Input — make/model picker lives inside the input frame footer.
          Disabled while initial messages are loading so typed input
          can't be overwritten by setMessages mid-stream. */}
      {/* Scribe session boundary (P2) — transient in this PR; a later PR
          persists it on the first message's metadata. */}
      {isScribe && scribeSessionBoundary && (
        <p className={cn(ledgerStyles.serif, ledgerStyles.composer, "mb-1 pl-3 text-sm italic text-ink-muted md:pl-[22px]")}>
          {scribeSessionBoundary.idleHours !== null
            ? `New session, after ${scribeSessionBoundary.idleHours} hours away.`
            : "New session."}
        </p>
      )}
      <FolderContextChips gates={folderGates} />
      <ChatInput
        value={input}
        onChange={setInput}
        onSubmit={wrappedHandleSend}
        onStop={mirroring ? stopMirrored : stop}
        status={mirroring ? "streaming" : status}
        disabled={loadingInitial}
        onMentionSearch={handleMentionSearch}
        onResolveMention={handleResolveMention}
        onMentionInserted={notifyMentionInserted}
        mentionResults={mentionResults}
        commandItems={commandItems}
        onAttachCharter={attachCharter}
        activeCharter={activeCharter}
        activeQuest={activeQuest}
        onOpenQuestLedger={(nodeId) =>
          useContentStore.getState().setSelectedContentId(nodeId)
        }
        onOpenCharter={(nodeId) =>
          useContentStore.getState().setSelectedContentId(nodeId)
        }
        onDetachCharter={detachCharter}
        attachments={attachments}
        onAddFiles={addAttachmentFiles}
        onRemoveAttachment={removeAttachment}
        attachmentsUploading={attachmentsUploading}
        supportsImages={supportsImageAttachments}
        treePick={isScribe}
        ledger={isScribe}
        placeholder={isScribe ? "Write to Scribe" : undefined}
        footerLeading={
          <div className="flex min-w-0 items-center">
            {isScribe ? (
              <ScribeRungPicker
                connections={scribeConnections}
                value={scribeRungId}
                onChange={setScribeRung}
                disabled={busy}
              />
            ) : (
              <MakeAndModelPicker
                providerId={providerId}
                modelId={modelId}
                onChange={handleModelChange}
                disabled={busy}
                contributors={mixed.contributors as AIProviderId[]}
                compact
              />
            )}
            {/* Launch context chip (P9): where Scribe was opened from; × clears. */}
            {isScribe && scribeLaunchedFrom && (
              <span
                className="ml-2 inline-flex max-w-[220px] shrink-0 items-center gap-1 rounded-full border border-edge px-2 py-0.5 text-[11px] text-ink-muted"
                title={`Launched from ${scribeLaunchedFrom.title}`}
              >
                <PenLine className="h-3 w-3 shrink-0" />
                <span className="truncate">{scribeLaunchedFrom.title}</span>
                <button
                  type="button"
                  onClick={() => setScribeLaunchedFrom(null)}
                  aria-label="Clear launch context"
                  className={cn("rounded-full p-0.5", HOVER_WASH, FOCUS_RING)}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
            {/* AI 3.8: pin + context moved into the labeled control panel —
                the rail keeps only the model picker (condensed by design). */}
            <ChatControlPanel
              targetFolder={targetFolder}
              targetInherited={targetInherited}
              targetLocation={effectiveLocation}
              onTargetChange={handleTargetChange}
              outputTarget={outputTarget}
              onOutputTargetChange={setOutputTarget}
              hasOrigin={Boolean(contentId)}
              originTitle={originTitle}
              modelPinned={modelPinned}
              onModelPinnedChange={setModelPinned}
              providerId={providerId}
              modelId={modelId}
              searchBackend={searchBackend}
              onSearchBackendChange={setSearchBackend}
              activeContextId={activeContextId}
              onContextChange={handleContextChange}
              busy={busy}
              surface={isScribe ? "scribe" : undefined}
              contextLedger={
                messages.length > 0 ? (
                  <ContextLedger messages={messages} vendor={activeVendor} actions={markActions} compact />
                ) : undefined
              }
            />
          </div>
        }
      />
    </div>
  );
}

/**
 * Header title — shows the active provider's brand icon + the model
 * display name. Replaces the generic "AI Chat" so users see which model
 * is answering them, à la ChatGPT/Claude.
 */
function HeaderTitle({
  providerId,
  modelId,
}: {
  providerId: string;
  modelId: string;
}) {
  const theme = getProviderTheme(providerId, useResolvedTheme());
  const provider = useMemo(
    () => PROVIDER_CATALOG.find((p) => p.id === providerId),
    [providerId],
  );
  const modelName = useMemo(
    () => provider?.models.find((m) => m.id === modelId)?.name ?? modelId,
    [provider, modelId],
  );
  return (
    <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 min-w-0">
      <span
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{
          background: theme.bubbleTint,
          color: theme.brandColor,
        }}
      >
        <ProviderIcon providerId={providerId} className="h-3 w-3" />
      </span>
      <span className="font-medium truncate" style={{ color: theme.brandColor }}>
        {modelName}
      </span>
    </div>
  );
}

/**
 * Two-step delete: first click arms the action and shows an
 * "Are you sure?" confirm button; second click clears messages. A
 * 3-second timeout auto-disarms so the user doesn't end up with a
 * permanently-armed dangerous button.
 */
function DeleteWithConfirm({
  onConfirm,
  destructive,
}: {
  onConfirm: () => void;
  /**
   * When true, the confirm pill says "Delete chat" — the action will
   * remove the Conversation entirely. When false, it says "Clear" —
   * the action only resets the local message view.
   */
  destructive: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  if (!armed) {
    return (
      <button
        onClick={() => setArmed(true)}
        title={destructive ? "Delete chat" : "Clear chat"}
        className="rounded p-1.5 text-ink-muted hover:bg-wash-1 hover:text-ink-danger transition-colors"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );
  }
  return (
    <button
      onClick={() => {
        setArmed(false);
        onConfirm();
      }}
      title={
        destructive
          ? "Confirm delete (click again, auto-cancels in 3s)"
          : "Confirm clear (click again, auto-cancels in 3s)"
      }
      className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium bg-destructive-fill text-destructive-foreground transition-opacity hover:opacity-90"
    >
      <Trash2 className="h-3 w-3" />
      {destructive ? "Delete" : "Confirm"}
    </button>
  );
}

/**
 * Skeleton placeholder shown while initial chat history is loading
 * from the API. Two-bubble pattern (user-tinted right, assistant-tinted
 * left) approximates what the real messages will look like, so the
 * panel doesn't "pop" when content arrives.
 */
function LoadingMessages() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4">
      <div className="flex w-full max-w-[280px] flex-col gap-2 opacity-50 animate-pulse">
        <div className="ml-auto h-7 w-2/3 rounded-xl bg-blue-500/20" />
        <div className="h-8 w-3/4 rounded-xl bg-wash-2" />
        <div className="ml-auto h-7 w-1/2 rounded-xl bg-blue-500/20" />
      </div>
      <p className="text-[11px] text-ink-muted">
        Loading chat…
      </p>
    </div>
  );
}

/** Welcome state when no messages */
function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-wash-1 border border-hairline mb-3">
        <Bot className="h-6 w-6 text-ink-muted" />
      </div>
      <p className="text-sm font-medium text-ink">How can I help?</p>
      <p className="mt-1 max-w-56 text-xs text-ink-muted">
        Ask about your notes, get summaries, or explore ideas.
      </p>
    </div>
  );
}
