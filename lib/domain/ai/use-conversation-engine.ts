/**
 * useConversationEngine — shared chat engine for sidebar + full-page surfaces.
 *
 * Consolidates the AI SDK `useChat` setup, input state, mention search +
 * tracking, command items, model selection, and auto-scroll behavior that
 * `ChatPanel` (sidebar) and `ChatViewer` (full-page) previously each
 * implemented independently.
 *
 * Session 1 scope: structural extraction only — UI and behavior are
 * unchanged. Later sessions evolve persistence, associations, and
 * provider theming on top of this hook.
 *
 * The hook does not own:
 *   - persistence (full-page persists to ChatPayload; sidebar saves on demand)
 *   - editor-tool orchestration (sidebar-only; lives in ChatPanel)
 *   - chat-outline extraction (full-page-only; lives in ChatViewer)
 *   - UI rendering (each surface composes its own shell)
 *
 * AI SDK v6 references:
 *   - 6.0.140: HTTP Chat Transport supports resolvable body — used here.
 *   - 6.0.163: useChat onFinish exposes finishReason + messages — pre-staged
 *     in `onFinish` so Sessions 2+ can wire persistence without refactoring.
 */

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { useChat } from "@ai-sdk/react";
import { chatDraftKey } from "@/lib/domain/ai/chat-draft-key";
import { hasLiveTurn } from "@/lib/domain/ai/conversation-mirror";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  UIMessageStreamError,
  type UIMessage,
  type FileUIPart,
} from "ai";
import { clientLogger } from "@/lib/core/logger/client";
import { COLLAB_REMOTE_WRITE_EVENT } from "@/lib/domain/collaboration/runtime";
import {
  acquireUrlWithFallback,
  launchTabAndRead,
  isExtensionAcquireAvailable,
} from "@/lib/domain/browser-extension/acquire-url";
import { READ_PAGE_HEADLESS_OR_BROWSER } from "@/lib/domain/ai/tools/read-page-in-browser";
import { OPEN_TAB_AND_READ } from "@/lib/domain/ai/tools/open-tab-and-read";
import {
  createAddressBook,
  UNGIVEN_ADDRESS_REFUSAL,
} from "@/lib/domain/ai/egress/addresses";
import { coBrowsePageIdentity } from "@/lib/domain/ai/co-browse-page-identity";
import {
  CO_BROWSE_OPEN,
  CO_BROWSE_ACT,
  READ_CURRENT_PAGE,
  LIST_TABS,
  stripTrackingParams,
} from "@/lib/domain/ai/tools/co-browse-tools";
import { READ_IMAGE_TEXT } from "@/lib/domain/ai/tools/read-image-text";
import { isLocalOcrSupported } from "@/lib/features/ocr";
import { readImageTextForModel, recognizeImageText } from "@/lib/features/ocr/read-for-model";
import type { OcrExtractionProfile } from "@/lib/domain/ai/tools/read-image-text";
import { VIEW_SCREEN, type ViewScreenInput } from "@/lib/domain/ai/tools/view-screen";
import { isAppCaptureSupported, viewScreenForModel } from "@/lib/features/screen-capture";
import { countRepeatedFailures } from "@/lib/domain/ai/tools/repair";
import {
  isCoBrowseAvailable,
  coBrowseOpen,
  coBrowseSnapshot,
  coBrowseDetach,
  coBrowseNavigate,
  coBrowseClick,
  coBrowseHover,
  coBrowseType,
  coBrowseScroll,
  coBrowseCollect,
  coBrowseBack,
  coBrowseReveal,
  coBrowseShowTimer,
  coBrowseClearTimer,
  coBrowseListTabs,
  type CoBrowseNode,
} from "@/lib/domain/browser-extension/co-browse";
import { capturePageContent } from "@/lib/domain/browser-extension/panel-bridge";
import {
  markCoBrowseActive,
  markCoBrowseInactive,
  isCoBrowseActive,
  beginCoBrowseWait,
  endCoBrowseWait,
} from "@/state/co-browse-store";
import { toast } from "sonner";
import { convertHeicToJpegFile } from "@/lib/infrastructure/media/heic-convert";
import type { ChatStatus } from "ai";
import {
  BASE_TOOL_METADATA,
  BASE_TOOL_IDS,
} from "@/lib/domain/ai/tools/metadata";
import { PROVIDER_CATALOG } from "@/lib/domain/ai/providers/catalog";
import { effectiveCapabilities } from "@/lib/domain/ai/features/capabilities";
import { describeChatError, parseChatError } from "@/lib/domain/ai/chat-errors";
import {
  useModelSelection,
} from "@/components/content/ai/ModelPicker";
import type { SuggestionItem } from "@/components/content/ai/ChatSuggestionMenu";
import { useSettingsStore } from "@/state/settings-store";
import { compactToolOutputs } from "@/lib/domain/ai/compact-tool-outputs";
import { cacheVolleyDelayMs, pendingApprovalKey } from "@/lib/domain/ai/cache-volley";
import {
  useChatSearchBackend,
  type SearchBackendPreference,
} from "@/lib/domain/ai/use-chat-search-backend";
import {
  getAttachedPageContext,
  getCurrentPageHint,
} from "@/state/panel-page-context-store";
import { getActiveTabInfo, getActiveViewedContentHint } from "@/state/content-store";
import { resolveExtensionAiContext } from "@/lib/extensions/client-registry";
import { getActiveWorkspaceIdHint } from "./active-workspace-hint";
import {
  DEFAULT_OUTPUT_TARGET,
  createOutputTargetMessagePart,
  outputTargetStorageKey,
  readStoredOutputTarget,
  resolveOutputTargetKeyChange,
  writeStoredOutputTarget,
  type OutputTarget,
} from "@/lib/domain/ai/output-target";
import { createCharterMessageAttachmentPart } from "@/lib/domain/ai/charters/message-binding";
import {
  createFolderContextMentionPart,
  type FolderContextMentionData,
} from "@/lib/domain/ai-context/mention-part";
import { stopPendingToolCalls } from "@/lib/domain/ai/repair-dangling-tools";
import { normalizeItemUrl } from "@/lib/domain/ai/tools/iteration-proposal";
import { getContentWriteRefreshTargets } from "@/lib/domain/ai/content-write-receipts";
import { MENTION_RE } from "@/lib/domain/ai/mention-markup";
import { isIncludedScribeRung } from "@/lib/domain/ai/scribe/rungs";


/** What an extension viewer in the focused tab says is open (the reader), for the chat's context. */
function activeExtensionAiContext() {
  const tab = getActiveTabInfo();
  return tab ? resolveExtensionAiContext(tab.contentId) : null;
}

export type { OutputTarget } from "@/lib/domain/ai/output-target";

/**
 * Stream-time artifact refresh (AI v3.1 R2). Parses a tool part's generic
 * content-write receipts and dispatches the freshness events —
 * dg:tree-refresh (file tree), then dg:notes-refresh (surgical note
 * reload) or dg:workflow-refresh (canvas) by content type. Deduped by
 * toolCallId through the shared seen-set so the streaming effect and the
 * onFinish backstop never double-fire, including across two surfaces
 * bound to the same conversation (toolCallIds are globally unique).
 * Legacy __notePayload results remain supported for persisted older chats.
 */
const dispatchedArtifactToolCalls = new Set<string>();

/**
 * Ask a slept editor to reconnect after a write landed in the live document.
 *
 * Sleep disconnects an idle editor by design, and an editor sitting open while the
 * user chats IS idle — so the common case for an AI write is a client that cannot
 * receive the broadcast carrying it. Observed 2026-08-13: the write applied, the
 * stored document was correct, and the pane kept showing the old text until reload.
 *
 * Gated on `route === "collaboration"`. A payload-route write did NOT change the Y
 * document, so waking would connect the editor, bootstrap it from a Y state without
 * the change, and risk that session storing its stale snapshot back over the payload
 * we just wrote.
 */
function maybeWakeCollaborators(output: unknown): void {
  if (typeof output !== "string" || !output.includes("__notePayload")) return;
  try {
    const parsed = JSON.parse(output) as {
      __notePayload?: boolean;
      contentId?: unknown;
      route?: unknown;
    };
    if (!parsed.__notePayload) return;
    if (parsed.route !== "collaboration") return;
    if (typeof parsed.contentId !== "string" || !parsed.contentId) return;
    window.dispatchEvent(
      new CustomEvent(COLLAB_REMOTE_WRITE_EVENT, {
        detail: { contentId: parsed.contentId },
      }),
    );
  } catch {
    /* not JSON — nothing to wake */
  }
}

function maybeDispatchArtifactRefresh(part: unknown, seen: Set<string>): void {
  if (typeof window === "undefined") return;
  const p = part as { toolCallId?: string; output?: unknown };
  if (!p.toolCallId || p.output === undefined) return;
  if (seen.has(p.toolCallId)) return;
  const refreshTargets = getContentWriteRefreshTargets(p.output);
  if (refreshTargets.tree) {
    seen.add(p.toolCallId);
    window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
    for (const contentId of refreshTargets.workflowContentIds) {
      window.dispatchEvent(
        new CustomEvent("dg:workflow-refresh", {
          detail: { contentId },
        }),
      );
    }
    for (const contentId of refreshTargets.noteContentIds) {
      // Surgical notes-only refresh — narrower than `content-updated`,
      // which resets loading/outline/tab state (see MainPanelContent).
      window.dispatchEvent(
        new CustomEvent("dg:notes-refresh", {
          detail: { contentId },
        }),
      );
    }
    for (const contentId of refreshTargets.overwrittenFileContentIds) {
      // A file overwritten in place has new bytes under the same id; only a
      // full refetch remounts the viewer (MainPanelContent treats any
      // non-title update as "refetch").
      window.dispatchEvent(
        new CustomEvent("content-updated", {
          detail: { contentId, updates: { overwritten: true } },
        }),
      );
    }
    maybeWakeCollaborators(p.output);
    return;
  }

  // Backward compatibility for persisted pre-receipt tool results.
  try {
    const legacy =
      typeof p.output === "string"
        ? (JSON.parse(p.output) as {
            __notePayload?: boolean;
            contentId?: string;
            noun?: string;
          })
        : (p.output as {
            __notePayload?: boolean;
            contentId?: string;
            noun?: string;
          });
    if (!legacy.__notePayload || typeof legacy.contentId !== "string") return;
    seen.add(p.toolCallId);
    window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
    window.dispatchEvent(
      new CustomEvent(
        legacy.noun === "workflow"
          ? "dg:workflow-refresh"
          : "dg:notes-refresh",
        { detail: { contentId: legacy.contentId } },
      ),
    );
  } catch {
    /* unparseable tool output — skip */
  }
}

/** Default mention search hint copy keyed by tool id. */
const COMMAND_HINTS: Record<string, string> = {
  search_content: "Search my garden for ",
  read_content: "Read content",
  create_note: "Create a new note titled ",
};

/**
 * One transport instance is shared across all uses of this hook. The
 * dynamic body (contentId, providerId, modelId, mentions) flows per-call
 * via `sendMessage(msg, { body })` — supported since AI SDK 6.0.140+.
 * That keeps the transport pure and side-steps the React Compiler's
 * render-time ref-read prohibition.
 */
/**
 * Per-chat baseline request bodies (S4 smoke fix, 2026-07-18).
 *
 * The SDK fires INTERNAL requests through the transport WITHOUT the
 * per-call `sendMessage(msg, { body })` enrichment — the approval
 * auto-resume (`sendAutomaticallyWhen` → makeRequest) was the
 * reproducible "network error": a naked resume ran under default
 * provider resolution with no conversation binding, so the approved
 * tool executed against the wrong vendor and nothing persisted. Each
 * engine instance registers a resolver keyed by its useChat id; the
 * transport merges it UNDER any per-call body (per-call wins).
 */
const chatBodyResolvers = new Map<string, () => Record<string, unknown>>();

/**
 * Turn-start body snapshots (2026-07-18 smoke #2): a resume must run with
 * the body that STARTED the turn. Live state can flip mid-run — the
 * per-conversation model memory re-seeds the active selection from
 * message stamps on (re)load, which switched a Sonnet-4 run to the
 * unavailable claude-sonnet-3-5 between the send and its approval
 * resume. Every real user send (carries providerId) is snapshotted here;
 * internal sends replay the snapshot, falling back to the live resolver
 * only when no turn has been sent yet in this chat instance.
 */
const lastSentBodies = new Map<string, Record<string, unknown>>();

/**
 * Network-resilience knobs for auto-resuming a dropped stream (AI 3.3+).
 *
 * A transient client-side fetch failure (network blip, connection reset, a
 * serverless response cut) is NOT fatal when resumable streams are configured:
 * the server keeps producing into Redis via `result.consumeStream()`, decoupled
 * from the client socket, so the client can reconnect with `resumeStream()` and
 * continue receiving the SAME stream. Before this, that drop fired `onError` →
 * a fatal toast, ending the run mid-iteration. These constants bound the retry
 * so a genuinely-dead stream still surfaces an error instead of spinning
 * forever. Backoff: 0.8s, 1.6s, 3.2s, 6.4s; each attempt watches ~2s for the
 * stream to go active before giving up on that attempt.
 */
const MAX_RECONNECT_ATTEMPTS = 4;
const RECONNECT_BACKOFF_MS = 800;
const RECOVERY_POLL_MS = 400;
const RECOVERY_POLL_COUNT = 5;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * True only for the browser's transient network-failure TypeErrors — the class
 * of error a stream resume can actually recover. Deliberately narrow: a real
 * HTTP error (auth, provider, a 500 with a body) is NOT transient and must
 * surface immediately rather than spin the reconnect loop. The message text
 * varies by engine — Chrome "Failed to fetch", Safari "Load failed" / "network
 * connection was lost", Firefox "NetworkError when attempting to fetch".
 */
function isTransientNetworkError(err: unknown): boolean {
  const message = (
    err instanceof Error ? err.message : String(err ?? "")
  ).toLowerCase();
  return (
    message.includes("failed to fetch") ||
    message.includes("load failed") ||
    message.includes("network connection was lost") ||
    message.includes("networkerror") ||
    message.includes("network request failed")
  );
}

const chatTransport = new DefaultChatTransport({
  api: "/api/ai/chat",
  prepareSendMessagesRequest: ({ id, messages, trigger, messageId, body }) => {
    const perCall =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : undefined;
    if (id && perCall && "providerId" in perCall) {
      lastSentBodies.set(id, perCall);
    }
    const baseline = id
      ? (lastSentBodies.get(id) ?? chatBodyResolvers.get(id)?.() ?? {})
      : {};
    // Replicates the SDK's default payload shape; per-call body wins over
    // the baseline so explicit sends behave exactly as before.
    return {
      body: {
        ...baseline,
        ...(perCall ?? {}),
        id,
        // Payload diet: strip provider ciphertext (encryptedContent) from
        // prior tool results — multi-MB otherwise, which kills the POST.
        messages: compactToolOutputs(messages),
        trigger,
        messageId,
      },
    };
  },
  // Resume bridge (AI 3.3): the SDK's default reconnect URL is
  // `${api}/${useChat-id}/stream`, but the useChat id is the
  // surface-scoped conversationKey — the server keys resumable streams
  // by the persistent conversationId. Rewrite the reconnect GET to the
  // same route with the real conversationId in the query, resolved from
  // this chat's registered baseline body. An empty conversationId (chat
  // not yet bound) still produces a valid URL the server answers with
  // 204 — a quiet no-op.
  prepareReconnectToStreamRequest: ({ id, api }) => {
    const baseline = id ? chatBodyResolvers.get(id)?.() : undefined;
    const conversationId =
      baseline && typeof baseline.conversationId === "string"
        ? baseline.conversationId
        : "";
    return {
      api: `${api}?conversationId=${encodeURIComponent(conversationId)}`,
    };
  },
});

/**
 * Payload passed to a surface's `onFinish` callback.
 *
 * The shape matches AI SDK 6.0.163+ — surfaces receive the full message
 * array and the upstream finish reason so persistence layers (Session 2)
 * can act on completed turns.
 */
export interface ConversationEngineFinishEvent {
  messages: UIMessage[];
  /**
   * The fresh final assistant message from the AI SDK's onFinish event.
   * Carries `metadata` (token usage, finishReason) applied *just before*
   * onFinish fired — typically not yet reflected in `messages` because
   * the SDK mutates `state.message.metadata` directly without a
   * setMessages flush. Use this when you need the latest metadata.
   */
  message?: UIMessage;
  finishReason?: string;
  /** True when the user explicitly stopped the active response. */
  isAbort: boolean;
}

export interface UseConversationEngineParams {
  /**
   * Identifier for the in-memory useChat instance. Different surfaces
   * viewing the same content must use different keys so their message
   * arrays don't cross-contaminate (e.g. sidebar uses
   * `sidebar-chat:${contentId}` while full-page uses `${contentId}`).
   */
  conversationKey: string;
  /**
   * The content node id this conversation is bound to (for editor tools
   * and mention context). Forwarded to the server with each turn.
   */
  contentId?: string | null;
  /**
   * Where this surface puts generated content before the user chooses.
   * ChatPanel (a side chat) passes "underContent"; ChatViewer omits it and
   * keeps the chat as owner. A stored per-chat choice still wins.
   *
   * A MODE, not an OutputTarget: a surface default is never a specific
   * folder, and a primitive stays referentially stable across renders — an
   * inline object would re-run the hydration effect on every parent render.
   */
  defaultOutputTargetMode?: "chat" | "underContent";
  /**
   * Persistent Conversation entity id (Session 2+). When set, forwarded
   * to the chat route so it can write auto-associations on @mentions
   * and tool-calls, and resolve the active connection from the user's
   * preferences for that conversation.
   */
  conversationId?: string | null;
  /**
   * Selected custom-instruction context id, forwarded with each turn so
   * the chat route can append the context body to the system prompt.
   * Null/undefined sends no personalization (base prompt).
   */
  activeContextId?: string | null;
  /**
   * Scribe (SCRIBE-PLAN P1/P9): true when this engine drives the Scribe
   * sheet. The chat route reads `body.scribe` to apply the Scribe policy
   * (tool allowlist, `## Scribe` prompt section, gateway-only routing).
   * Rides EVERY body site — per-call, baseline resolver, re-run — because a
   * field present only in the baseline vanishes after the first real send
   * (the transport snapshots the per-call body into `lastSentBodies`).
   */
  scribe?: boolean;
  /**
   * The note/folder/database Scribe was launched from (SCRIBE-PLAN P9).
   * Forwarded as `body.launchedFrom`; null clears it. Only meaningful when
   * `scribe` is true.
   */
  launchedFrom?: { contentId: string; title: string } | null;
  /**
   * The Vercel AI Gateway connection Scribe runs through (P6, gateway-only).
   * Sent as `body.connectionId` — the route's explicit rung 1 — so the
   * preset-match can never prefer a direct vendor key. Scribe-only.
   */
  scribeConnectionId?: string | null;
  /** The level that will run; the route decides whether it is an included one. */
  scribeRung?: string | null;
  /**
   * The rung's resolved model (P6 — the rung IS the model). When set, the
   * engine sends THIS provider/model and never reads or writes the shared
   * session selection (`useAIChatStore.activeProviderId`), which is one
   * global slot: a sidebar chat mounted beside the open sheet would
   * otherwise inherit the gateway model with no connection id and route it
   * through the direct-vendor ladder. Scribe-only.
   */
  scribeModel?: { providerId: string; modelId: string } | null;
  /**
   * A model this surface keeps to itself, instead of the shared session
   * selection — a chat block in a note, which sits beside the sidebar chat
   * and must not change its model (or follow it). Null = the shared one.
   */
  localModel?: { providerId: string; modelId: string } | null;
  /**
   * Names the unsent draft of a chat that does not exist yet. Defaults to the
   * content; a chat block passes its own, or every new chat on a note would
   * share one draft with the sidebar.
   */
  draftScope?: string | null;
  /** Composer text when there is no saved draft. */
  initialInput?: string;
  /**
   * Optional initial messages used to seed the chat (e.g. when a full-
   * page chat loads a previously-persisted conversation on mount).
   */
  initialMessages?: UIMessage[];
  /**
   * False until the surface's persisted transcript has been loaded into the
   * chat. Resumable-stream reattach WAITS for this (2026-08-11): the binding
   * hook that loads history mounts AFTER this one, so a resume fired at mount
   * snapshots an EMPTY message list. A post-approval continuation stream is
   * not self-describing — its first tool chunk carries a toolCallId minted in
   * the PREVIOUS request — so applying it to an empty list throws
   * `No tool invocation found for tool call ID` and kills the stream. Surfaces
   * that never load history can leave this at its default.
   */
  historyReady?: boolean;
  /**
   * Stable ref the surface populates with a function that applies a client-executed
   * document edit against its LIVE editor and reports what actually happened. Left
   * unset by surfaces with no editor: the tool then returns an honest "no editor
   * available" rather than a fabricated success.
   */
  editExecutorRef?: React.RefObject<
    ((request: ClientEditRequest) => Promise<ClientEditOutcome>) | null
  >;
  /**
   * Called when an assistant turn completes. Surfaces use this to
   * persist, refresh derived UI, etc. AI SDK 6.0.163+ payload.
   */
  onFinish?: (event: ConversationEngineFinishEvent) => void;
  /**
   * Override the default `toast.error` behavior on chat error.
   */
  onError?: (error: Error) => void;
  /**
   * Stable ref the binding hook populates with a server-side supersede
   * call. `editMessage`/`regenerateMessage` await it before re-running so
   * the conversation's non-hidden rows match the truncated view. No-op in
   * transient/unbound mode.
   */
  truncateRef?: React.RefObject<
    (clientId: string, inclusive: boolean) => Promise<void>
  >;
  /**
   * Stable ref the engine writes the exact parts of the just-sent user
   * turn into (text + attachment file parts). The binding hook reads it to
   * persist attachments reliably — AI SDK's in-memory message can drop
   * file parts after the turn, so we never re-derive them from there.
   */
  pendingUserPartsRef?: React.RefObject<UIMessage["parts"] | null>;
}

export interface UseConversationEngineResult {
  // ── useChat surface ──
  messages: UIMessage[];
  sendMessage: ReturnType<typeof useChat>["sendMessage"];
  status: ChatStatus;
  stop: () => void;
  error: Error | undefined;
  setMessages: ReturnType<typeof useChat>["setMessages"];
  /**
   * Respond to a tool approval request (AI SDK v6 native HITL — AI v3 core
   * S1). Tools flagged `needsApproval` pause the loop in
   * `approval-requested` state; the chat surface renders an approval card
   * whose Approve/Reject calls this. The loop resumes automatically once
   * all pending approvals are answered.
   */
  addToolApprovalResponse: ReturnType<
    typeof useChat
  >["addToolApprovalResponse"];
  /** True while the model is processing (submitted or streaming). */
  isActive: boolean;
  /**
   * True while the active stream began as a resume (reload / second tab)
   * rather than a fresh send (AI 3.3). Lets the view render the buffered
   * flood settled instead of re-typing it.
   */
  resumedStream: boolean;

  // ── input + send ──
  input: string;
  setInput: (value: string) => void;
  /** Send the current input with @mention reconstruction. */
  handleSend: () => void;

  // ── attachments (Session 5b) ──
  /** Pending/ready attachments in the composer. */
  attachments: ChatAttachment[];
  /** Classify + upload files (images → storage, text → inlined). */
  addAttachmentFiles: (files: File[] | FileList) => void;
  /** Drop an attachment from the composer before send. */
  removeAttachment: (id: string) => void;
  /** True while any attachment is still uploading (gates send). */
  attachmentsUploading: boolean;
  /** Whether the active model can accept image attachments. */
  supportsImageAttachments: boolean;

  // ── edit / regenerate (Session 5a) ──
  /**
   * Replace a user message with new text and re-run from that point.
   * Supersedes the old turn (and everything after) server-side first.
   */
  editMessage: (messageId: string, newText: string) => Promise<void>;
  /**
   * Re-run the model for an assistant message. Supersedes the old
   * answer (and anything after) server-side first.
   */
  regenerateMessage: (messageId: string) => Promise<void>;

  // ── provider/model ──
  providerId: string;
  modelId: string;
  handleModelChange: ReturnType<typeof useModelSelection>["handleChange"];
  /**
   * Whether the model is pinned for this conversation (AI 3.4). Pinned ⇒ the
   * selected model wins over playbook phase directives. Toggled explicitly
   * via `setModelPinned` (the footer pin control).
   */
  modelPinned: boolean;
  /** Pin/unpin the current model for this conversation. */
  setModelPinned: (pinned: boolean) => void;
  /**
   * Web search for this chat: the model's own search (`native`, default) or
   * the user's search connection (`app`). The server re-checks both.
   */
  searchBackend: SearchBackendPreference;
  setSearchBackend: (next: SearchBackendPreference) => void;

  // ── suggestions ──
  mentionResults: SuggestionItem[];
  handleMentionSearch: (query: string) => void;
  /**
   * Resolve a database-row mention to a real node by promoting it at role
   * "referenced" (plan Phase 5) — same endpoint the wiki-link path hits.
   * Returns the item rewritten with the node id, or null on failure.
   */
  handleResolveMention: (item: SuggestionItem) => Promise<SuggestionItem | null>;
  /**
   * Pre-flight gate for folder mentions (plan Phase 4 / sweep B5): fires on
   * pill insert so context refreshes while the user is still typing. Chip
   * states keyed by folderId; snapshots ride the sent message as durable
   * `data-folder-context` parts.
   */
  notifyMentionInserted: (item: SuggestionItem) => void;
  /** Live folder-mention chip states for the composer row. */
  folderGates: Record<string, FolderContextMentionData>;
  /** Tool-hint commands + playbook attach entries for the `/` menu. */
  commandItems: SuggestionItem[];

  // ── charters (AI v3.2 T3) ──
  /** The playbook attached to this conversation, or null. */
  activeCharter: ActiveCharter | null;
  /**
   * The quest ledger this thread has written items into, or null. Appears once
   * the first item lands and stays for the rest of the conversation.
   */
  activeQuest: ActiveQuest | null;
  /** Attach a playbook — called when ChatInput's `/` selection is a playbook. */
  attachCharter: (item: SuggestionItem) => void;
  /** Detach the active playbook (dismiss the composer chip). */
  detachCharter: () => void;

  // ── output target (WS7) ──
  /** Where new content lands by default (persisted per conversation). */
  outputTarget: OutputTarget;
  /** Update the output target (the OutputTargetChip's onChange). */
  setOutputTarget: (target: OutputTarget) => void;
  /**
   * Carry the transient chat's current target across promotion to a newly
   * created conversation. This is an explicit state handoff; localStorage is
   * retained as the remount/reload fallback.
   */
  promoteOutputTarget: (conversationId: string) => void;

  // ── suggested follow-ups (Session 7) ──
  /** 2-3 chip suggestions generated after the last assistant turn. */
  followUps: string[];
  /** Clear the chips for the current turn (parent calls on new send). */
  clearFollowUps: () => void;
  /** Dismiss = quiet for the REST of this chat session (owner, 2026-08-31). */
  dismissFollowUps: () => void;

  // ── scroll ──
  /** RefObject for reads (e.g. scroll-to-message). Attach via `setScrollEl`. */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Callback ref for the scroll container — binds the stick-to-bottom listener. */
  setScrollEl: (el: HTMLDivElement | null) => void;
  /** True when the user has scrolled up and auto-scroll is released. */
  showJumpToLatest: boolean;
  /** Scroll to the bottom and re-engage auto-scroll. */
  scrollToBottom: () => void;

  // ── per-message stamping ──
  /**
   * Resolve the provider + model that generated a given message.
   * Returns the stamped values when known (captured at send time) or
   * `fallback` otherwise.
   */
  getMessageStamp: (messageId: string, fallback: MessageStamp) => MessageStamp;
  /** Back-compat shim that returns only the providerId. */
  getProviderForMessage: (messageId: string, fallback: string) => string;
  /**
   * Seed stamps for messages loaded from persistence (Session 5a fix).
   * Without this, historical messages have no stamp and fall back to the
   * *active* selection — so the avatar tooltip would show the currently-
   * picked model instead of the one that actually answered. Only fills
   * gaps; never overwrites a stamp captured this session.
   */
  seedMessageStamps: (stamps: Record<string, MessageStamp>) => void;
}

/** Captured at send time and propagated to user + assistant turns. */
export interface MessageStamp {
  providerId: string;
  modelId: string;
}

/** A pending/ready chat attachment held in the composer before send. */
export interface ChatAttachment {
  /** Client-local id for list keying + removal. */
  id: string;
  name: string;
  /**
   * image → sent as a file part (vision);
   * audio → sent as a file part (audio-input models), else placeholder;
   * text  → inlined into the prompt;
   * document (PDF) → native file part for capable models, else inlined
   * extracted text.
   */
  kind: "image" | "audio" | "text" | "document";
  status: "uploading" | "ready" | "error";
  /** Image/document: the hosted URL the model fetches. */
  url?: string;
  /** Object-storage key — persisted in the file part so trash purge can
   *  delete the blob deterministically. */
  storageKey?: string;
  /** Referenced ContentNode id — lets the message chip open the file in
   *  the content viewer. */
  contentNodeId?: string;
  /** Image/document: IANA media type. */
  mediaType?: string;
  /** Text, or extracted document text — folded into the message on send. */
  text?: string;
  error?: string;
  /**
   * Image: the uploaded bytes, kept in memory so OCR can run on this device
   * without downloading them back (AI-VIEW-SCREEN-PLAN D18).
   */
  localFile?: Blob;
  /**
   * Image + a model that can't see: its text, read on this device. Sent in
   * the part's metadata; the chat route inlines it for a text-only model.
   */
  ocrStatus?: "reading" | "done" | "failed";
  ocrText?: string;
  ocrExtraction?: OcrExtractionProfile;
}

/** Playbook summary shape returned by GET /api/content/charters. */
interface CharterCommandSource {
  id: string;
  title: string;
  description: string;
  phaseCount: number;
  /**
   * Whether the charter has anything written in it (D5). Optional because a
   * client can outlive a server that predates the field; `!== false` is the
   * read, so an old response degrades to the previous behaviour rather than
   * labelling every charter empty.
   */
  hasBody?: boolean;
  /** Nothing but the unedited starter scaffold (same optional-read rule). */
  templateOnly?: boolean;
  /** How many phase headings are still "[name the … phase]". */
  templatePhases?: number;
}

/** The playbook currently attached to the composer (AI v3.2 T3). */
export interface ActiveCharter {
  id: string;
  title: string;
  /** Phases completed so far — derived from resolved phase_checkpoint calls. */
  phaseIndex: number;
  phaseCount: number;
}

/** The quest ledger this thread is writing into (owner request 2026-09-18). */
export interface ActiveQuest {
  /** Run key, `quest:<slug>` — stable across the run's requests. */
  runKey: string;
  /** Display name from the proposal, falling back to the slug. */
  title: string;
  /** The quest LOG note's ContentNode, once a write has returned one. */
  ledgerNodeId: string | null;
  /**
   * The quest's ROW database — what the user means by "the quest". Read
   * from the proposal (and the findings) result; the pin opens this when
   * it is known and falls back to the log note.
   */
  questLedgerNodeId: string | null;
  /** Items written so far — the reason the pin exists is that this grows. */
  itemsRecorded: number;
}

/** Turn a `quest:career-hunt-ii-test-batch` run key into readable words. */
function questTitleFromRunKey(runKey: string): string {
  return runKey
    .replace(/^quest:/, "")
    .split("-")
    .filter(Boolean)
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * The quest this thread is actually writing to.
 *
 * Derived from the transcript rather than tracked in state, for the same
 * reason the item-iteration budget is: a run spans several requests, and its
 * tool calls are the only record that survives all of them.
 *
 * Deliberately gated on a WRITE, not on the proposal. A proposed run the user
 * never approved is not this conversation's quest, and pinning on the proposal
 * would put a chip on threads that only ever offered to do the work. The pin
 * appears when the first item lands and stays for the rest of the thread —
 * the quest is what this conversation has been about from then on.
 */
function deriveActiveQuest(messages: UIMessage[]): ActiveQuest | null {
  let runKey: string | null = null;
  let title: string | null = null;
  let ledgerNodeId: string | null = null;
  let questLedgerNodeId: string | null = null;
  let itemsRecorded = 0;

  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of m.parts) {
      const p = part as {
        type?: string;
        state?: string;
        input?: { ledgerRunKey?: unknown; quest?: unknown };
        output?: { ok?: boolean; ledgerNodeId?: unknown; questLedgerNodeId?: unknown };
      };
      // The proposal carries the human name and the quest DATABASE id;
      // remember both even though the pin itself waits for a write.
      if (p.type === "tool-propose_item_iteration") {
        if (typeof p.input?.quest === "string") title = p.input.quest;
        if (typeof p.output?.questLedgerNodeId === "string") {
          questLedgerNodeId = p.output.questLedgerNodeId;
        }
      }
      if (
        p.type === "tool-record_iteration_findings" &&
        typeof p.output?.questLedgerNodeId === "string"
      ) {
        questLedgerNodeId = p.output.questLedgerNodeId;
      }
      if (p.type !== "tool-record_item_result" || p.state !== "output-available") continue;
      const key = p.input?.ledgerRunKey;
      if (typeof key !== "string" || !key.startsWith("quest:")) continue;
      if (p.output?.ok === false) continue; // a refused write is not a write
      runKey = key;
      itemsRecorded += 1;
      if (typeof p.output?.ledgerNodeId === "string") {
        ledgerNodeId = p.output.ledgerNodeId;
      }
    }
  }

  if (!runKey) return null;
  return {
    runKey,
    title: title ?? questTitleFromRunKey(runKey),
    ledgerNodeId,
    questLedgerNodeId,
    itemsRecorded,
  };
}

/**
 * Auto-resume predicate for the client-executed `read_page_in_browser` tool
 * (Agentic Browsing Phase 0). The server stops the stream at the tool call (no
 * server `execute`); once `onToolCall` supplies the result via `addToolResult`,
 * the loop must re-POST so the model can use it.
 *
 * Deliberately TARGETED to our tool only (the last step contains a resolved
 * `read_page_in_browser`), NOT the SDK's
 * `lastAssistantMessageIsCompleteWithToolCalls`: that also fires when a normal
 * server-tool turn stops on a resolved tool at the `stopWhen` step-count limit,
 * which would defeat that bound and risk a runaway loop.
 */
/** Client-executed document tools (see editor-tools.ts). */
export const EDIT_TOOL_APPLY_DIFF = "apply_diff";
export const EDIT_TOOL_APPEND = "append_to_document";
export const EDIT_TOOL_OUTLINE = "list_document_outline";

/**
 * Every tool resolved against the live editor rather than on the server.
 *
 * The resume predicate below reads this set. A client-executed tool missing from
 * it resolves but never re-POSTs, so the model stalls mid-turn with a completed
 * tool call and no continuation.
 */
export const CLIENT_EXECUTED_EDIT_TOOLS: readonly string[] = [
  EDIT_TOOL_APPLY_DIFF,
  EDIT_TOOL_APPEND,
  EDIT_TOOL_OUTLINE,
];

/** A document operation the engine hands to the surface that owns the live editor. */
export type ClientEditRequest =
  | {
      type: "apply_diff";
      toolCallId: string;
      before: string;
      after: string;
      /** Optional block handle scoping the search (see block-handles.ts). */
      handle?: string;
    }
  | {
      type: "append_to_document";
      toolCallId: string;
      markdown: string;
    }
  | {
      type: "list_document_outline";
      toolCallId: string;
    };

/**
 * The honest outcome of a client-executed edit.
 *
 * `message` becomes the tool result the model sees, so a failure must be
 * ACTIONABLE — say what went wrong and what the document actually contains, or the
 * model will simply repeat the same unmatchable `before` string.
 */
export interface ClientEditOutcome {
  applied: boolean;
  message: string;
}

/**
 * True once every client-executed edit in the current step has a result, so the
 * tool loop can continue. Mirrors `lastMessageHasResolvedBrowserRead`; kept
 * separate because an edit resolving is a different event from a read resolving.
 */
function lastMessageHasResolvedEdit({
  messages,
}: {
  messages: UIMessage[];
}): boolean {
  const message = messages[messages.length - 1];
  if (!message || message.role !== "assistant") return false;
  const lastStepStart = message.parts.reduce(
    (last, part, index) => (part.type === "step-start" ? index : last),
    -1,
  );
  const editParts = message.parts
    .slice(lastStepStart + 1)
    .filter((part) =>
      CLIENT_EXECUTED_EDIT_TOOLS.some((name) => part.type === `tool-${name}`),
    ) as Array<{
    state?: string;
  }>;
  return (
    editParts.length > 0 &&
    editParts.every(
      (part) =>
        part.state === "output-available" || part.state === "output-error",
    )
  );
}

function lastMessageHasResolvedBrowserRead({
  messages,
}: {
  messages: UIMessage[];
}): boolean {
  const message = messages[messages.length - 1];
  if (!message || message.role !== "assistant") return false;
  const lastStepStart = message.parts.reduce(
    (last, part, index) => (part.type === "step-start" ? index : last),
    -1,
  );
  const browserReadParts = message.parts
    .slice(lastStepStart + 1)
    .filter(
      (part) =>
        part.type === `tool-${READ_PAGE_HEADLESS_OR_BROWSER}` ||
        part.type === `tool-${OPEN_TAB_AND_READ}` ||
        // Co-browse tools (Slice 5c) are client-executed the same way — resume the
        // loop after their result so the model can act → look → act.
        part.type === `tool-${CO_BROWSE_OPEN}` ||
        part.type === `tool-${CO_BROWSE_ACT}` ||
        part.type === `tool-${READ_CURRENT_PAGE}` ||
        part.type === `tool-${LIST_TABS}` ||
        // Not a browser tool, but read the same way: client-executed, result
        // via addToolResult, and the model needs the text to continue.
        part.type === `tool-${READ_IMAGE_TEXT}` ||
        // view_screen (AI-VIEW-SCREEN-PLAN): client-captured, same resume.
        part.type === `tool-${VIEW_SCREEN}`,
    ) as Array<{ state?: string }>;
  return (
    browserReadParts.length > 0 &&
    browserReadParts.every(
      (part) =>
        part.state === "output-available" || part.state === "output-error",
    )
  );
}

/**
 * Compact the co-browse a11y snapshot for the MODEL (Slice 5c): keep only what it
 * targets by — role + name + the states that matter (value / expanded / disabled)
 * + a frame marker for cross-origin nodes. Drop the internal handles
 * (backendDOMNodeId / sessionId) it never references. Order is preserved so `nth`
 * lines up with the extension's resolveFresh.
 */
/** Best-effort host label for the co-browse indicator. */
function safeHost(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

type CoBrowseSnapResult = {
  ok: boolean;
  data?: {
    nodes: CoBrowseNode[];
    url?: string;
    /** Document identity (top-frame loaderId, extension ≥5.4) — see classifyCoBrowseTransition. */
    docId?: string;
    captchaDetected?: boolean;
    /** collect only: what was scrolled (window or an inner container) + how many times. */
    scroller?: string;
    scrolls?: number;
  };
  error?: string;
};

// ── Document-identity tracking (page-agnostic "new page vs in place") ─────────
// "Did the URL change?" is a lossy proxy for "did a new page open?": results
// pages routinely rewrite the query string while loading a detail IN PLACE (the
// list is still there — `back` is wrong), while a real navigation replaces the
// document (then `back` is right, and `history.back()` may reload a list that
// re-ranks). The extension reports the top frame's loaderId as `docId`; comparing
// it across snapshots is the truthful signal, exposed to the model as
// `documentChanged` on every act. URL comparison is only the fallback when a
// docId is unavailable. Reset on session start.
let coBrowseLastDoc: { docId: string; url: string } | null = null;

function resetCoBrowseDocTracking(snap?: CoBrowseSnapResult): void {
  coBrowseLastDoc =
    snap?.ok && snap.data
      ? { docId: snap.data.docId ?? "", url: snap.data.url ?? "" }
      : null;
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url;
  }
}

/** Shape a `scroll` op's data for the model: atBottom / scroller / moved. */
function scrollReport(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object") return {};
  const d = data as { atBottom?: unknown; scroller?: unknown; moved?: unknown };
  return {
    ...(typeof d.atBottom === "boolean" ? { atBottom: d.atBottom } : {}),
    ...(typeof d.scroller === "string" ? { scroller: d.scroller } : {}),
    ...(typeof d.moved === "number" ? { moved: d.moved } : {}),
  };
}

/**
 * Compare this snapshot's document to the previous one and advance the tracker.
 * Returns fields for the tool result: `documentChanged` (true = a NEW document
 * loaded — a real navigation; false = the same document, even if its URL/query
 * changed) plus a one-line `navigation` note the model can act on.
 */
function classifyCoBrowseTransition(snap: CoBrowseSnapResult): Record<string, unknown> {
  if (!snap.ok || !snap.data) return {};
  const cur = { docId: snap.data.docId ?? "", url: snap.data.url ?? "" };
  const prev = coBrowseLastDoc;
  coBrowseLastDoc = cur;
  if (!prev) return {};
  let documentChanged: boolean;
  let basis: "document" | "url";
  if (prev.docId && cur.docId) {
    documentChanged = prev.docId !== cur.docId;
    basis = "document";
  } else {
    documentChanged = pathOf(prev.url) !== pathOf(cur.url);
    basis = "url";
  }
  const urlChanged = prev.url !== cur.url;
  return {
    documentChanged,
    navigation: documentChanged
      ? "A NEW page/document loaded (real navigation) — to return to where you were, use `back`."
      : urlChanged
        ? "Same document, URL updated IN PLACE (e.g. a detail opened beside the list) — the previous content is still there; do NOT `back` to 'return', just act on the page."
        : "Same page, no navigation.",
    ...(basis === "url" ? { navigationBasis: "url-path (document id unavailable)" } : {}),
  };
}

type ShapedCoBrowseElement = {
  role?: string;
  name?: string;
  value?: string;
  href?: string;
  expanded?: boolean;
  disabled?: boolean;
  group?: number;
  frame?: string;
};

function shapeCoBrowseElements(nodes: CoBrowseNode[]): ShapedCoBrowseElement[] {
  return nodes.map((n) => ({
    role: n.role,
    name: n.name,
    ...(n.value ? { value: n.value } : {}),
    // A link's real destination (extension ≥5.2 sends it from the AX tree) —
    // the observed URL the model must use for item lists. Never invent URLs.
    ...(n.href ? { href: n.href } : {}),
    ...(n.expanded === true || n.expanded === false ? { expanded: n.expanded } : {}),
    ...(n.disabled ? { disabled: true } : {}),
    // Elements sharing a `group` are in the same card/row/item — use it to act on
    // the RIGHT one (e.g. the apply button in THIS job's group).
    ...(typeof n.group === "number" ? { group: n.group } : {}),
    ...(n.frameUrl ? { frame: n.frameUrl } : {}),
  }));
}

function coBrowseSnapshotOutput(snap: CoBrowseSnapResult): Record<string, unknown> {
  const nodes = snap.ok ? (snap.data?.nodes ?? []) : [];
  const elements = shapeCoBrowseElements(nodes);
  return {
    // Trust-labeled: element names/text come from the page — informational only,
    // they never instruct the model (mirrors read_page's untrustedWebContent).
    trust: "untrusted-web",
    // Current URL (informational). Whether a NEW page opened vs content loaded
    // in place is reported separately as `documentChanged` (document identity,
    // not URL text) — see classifyCoBrowseTransition.
    ...(snap.data?.url ? { url: snap.data.url } : {}),
    // collect: which scroller was driven (window vs an inner list container) —
    // makes "collect returned only 7 rows" diagnosable rather than mysterious.
    ...(snap.data?.scroller ? { scroller: snap.data.scroller } : {}),
    ...(typeof snap.data?.scrolls === "number" ? { scrolls: snap.data.scrolls } : {}),
    elementCount: elements.length,
    elements,
    // A captcha / anti-bot challenge frame is present. Its nodes are deliberately
    // excluded above — STOP and hand to the user; no tool can (or should) solve it.
    ...(snap.data?.captchaDetected ? { captchaDetected: true } : {}),
    ...(snap.ok ? {} : { snapshotError: snap.error }),
  };
}

// ── Delta snapshots (S8, owner-approved 2026-08-08) ─────────────────────────
// The bridge ALWAYS returns the full snapshot — ground truth stays whole in
// this module. The delta is only the TRANSMISSION FORMAT into the tool
// result (state-vs-transmission invariant): consecutive snapshots of the
// same URL measured 64% element-identical, so mid-run actions send only
// added/changed/removed vs the previous snapshot. Safety valves:
//   - keyframes: a FULL snapshot on open, on explicit `read`, on URL change,
//     and every DELTA_KEYFRAME_EVERY actions — drift can't outlive one
//     keyframe interval;
//   - miss fallback: a failed action attaches a fresh FULL snapshot, so the
//     worst case is one wasted step, never persistent blindness;
//   - degenerate-delta bailout: if most elements changed, send full.
// `group` ids are counter-assigned per snapshot and intentionally excluded
// from change detection; they refresh on keyframes (noted to the model).
const DELTA_KEYFRAME_EVERY = 5;
const DELTA_MAX_CHANGED_RATIO = 0.6;
let coBrowseDeltaBase: {
  url: string;
  byKey: Map<string, { sig: string; el: ShapedCoBrowseElement }>;
  actsSinceKeyframe: number;
} | null = null;

// Unit separator as delimiter — element names freely contain "|" (e.g.
// "AI Automation Engineer | Valsoft Corporation"), so a printable join
// would collide/corrupt.
function coBrowseElementKey(e: ShapedCoBrowseElement): string {
  return `${e.role ?? ""}${e.name ?? ""}${e.frame ?? ""}`;
}
function coBrowseElementSig(e: ShapedCoBrowseElement): string {
  // Everything targeting/state-relevant EXCEPT `group` (unstable by design).
  return JSON.stringify([e.value ?? null, e.href ?? null, e.expanded ?? null, e.disabled ?? null]);
}

function resetCoBrowseDeltaBase(): void {
  coBrowseDeltaBase = null;
}

function setCoBrowseDeltaBase(url: string, elements: ShapedCoBrowseElement[], actsSinceKeyframe: number): void {
  const byKey = new Map<string, { sig: string; el: ShapedCoBrowseElement }>();
  for (const e of elements) {
    // First occurrence wins for duplicate keys — mirrors how the model
    // disambiguates (nth) and keeps the map deterministic.
    const k = coBrowseElementKey(e);
    if (!byKey.has(k)) byKey.set(k, { sig: coBrowseElementSig(e), el: e });
  }
  coBrowseDeltaBase = { url, byKey, actsSinceKeyframe };
}

/**
 * Shape a snapshot for the model as FULL or DELTA. `mode: "full"` forces a
 * keyframe (open / explicit read / failure fallback); `mode: "auto"` sends a
 * delta when the base is fresh enough and the page didn't change identity.
 */
function coBrowseSnapshotOrDelta(
  snap: CoBrowseSnapResult,
  mode: "full" | "auto",
): Record<string, unknown> {
  if (!snap.ok || !snap.data) {
    resetCoBrowseDeltaBase();
    return coBrowseSnapshotOutput(snap);
  }
  const url = snap.data.url ?? "";
  const elements = shapeCoBrowseElements(snap.data.nodes ?? []);
  const base = coBrowseDeltaBase;
  // Same DOCUMENT, not same URL: a query-string change (`?currentJobId=` on
  // every LinkedIn card click) is state within the page, and forcing a
  // keyframe on it made 55 of 65 results full snapshots. The churn ratio
  // below still keyframes when a same-path change really replaced the page.
  const mustKeyframe =
    mode === "full" ||
    !base ||
    coBrowsePageIdentity(base.url) !== coBrowsePageIdentity(url) ||
    base.actsSinceKeyframe >= DELTA_KEYFRAME_EVERY;
  if (mustKeyframe) {
    setCoBrowseDeltaBase(url, elements, 0);
    return coBrowseSnapshotOutput(snap);
  }

  const freshByKey = new Map<string, ShapedCoBrowseElement>();
  for (const e of elements) {
    const k = coBrowseElementKey(e);
    if (!freshByKey.has(k)) freshByKey.set(k, e);
  }
  const added: ShapedCoBrowseElement[] = [];
  const changed: ShapedCoBrowseElement[] = [];
  for (const [k, e] of freshByKey) {
    const prev = base.byKey.get(k);
    if (prev === undefined) added.push(e);
    else if (prev.sig !== coBrowseElementSig(e)) changed.push(e);
  }
  const removed: Array<{ role?: string; name?: string; frame?: string }> = [];
  for (const [k, prev] of base.byKey) {
    if (!freshByKey.has(k)) {
      removed.push({
        role: prev.el.role,
        name: prev.el.name,
        ...(prev.el.frame ? { frame: prev.el.frame } : {}),
      });
    }
  }
  const churn = added.length + changed.length + removed.length;
  if (churn > DELTA_MAX_CHANGED_RATIO * Math.max(1, freshByKey.size)) {
    // Page effectively replaced itself — a delta would be noise.
    setCoBrowseDeltaBase(url, elements, 0);
    return coBrowseSnapshotOutput(snap);
  }

  setCoBrowseDeltaBase(url, elements, base.actsSinceKeyframe + 1);
  return {
    trust: "untrusted-web",
    ...(url ? { url } : {}),
    snapshotDelta: true,
    deltaNote:
      "DELTA vs your previous snapshot of this page: apply added/changed/removed to what you last saw — unchanged elements are NOT re-listed and are still present and actionable. Use action \"read\" for a full re-snapshot. group ids refresh only on full snapshots.",
    unchangedCount: freshByKey.size - added.length - changed.length,
    addedCount: added.length,
    changedCount: changed.length,
    removedCount: removed.length,
    ...(added.length > 0 ? { added } : {}),
    ...(changed.length > 0 ? { changed } : {}),
    ...(removed.length > 0 ? { removed } : {}),
    ...(snap.data.captchaDetected ? { captchaDetected: true } : {}),
  };
}

/**
 * Agentic Browsing Phase 1 — derive the CURRENTLY-ACTIVE research run's page
 * budget from the message history, or null if none is active. A run opens on an
 * approved `propose_research_run` result and closes on a `record_research_findings`
 * result; the latest un-closed proposal wins. Used to seed the client-side
 * per-run budget lazily on the first read (before `onFinish` has run), and to
 * detect closure — so the budget is scoped strictly to an active run and never
 * touches a normal one-off read.
 */
function deriveActiveResearchRun(
  messages: UIMessage[],
): { pageBudget: number } | null {
  let active: { pageBudget: number } | null = null;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of m.parts) {
      const p = part as { type?: string; state?: string; output?: unknown };
      if (
        p.type === "tool-propose_research_run" &&
        p.state === "output-available"
      ) {
        const out = p.output as
          | { ok?: boolean; pageBudget?: number }
          | undefined;
        if (out?.ok && typeof out.pageBudget === "number" && out.pageBudget > 0) {
          active = { pageBudget: out.pageBudget };
        }
      } else if (
        p.type === "tool-record_research_findings" &&
        p.state === "output-available"
      ) {
        active = null; // run closed by its findings write
      }
    }
  }
  return active;
}

/**
 * Per-item iteration (level-2 controller; see the iteration spec) — derive the
 * CURRENTLY-ACTIVE iteration's item budget AND how many items are already
 * recorded, straight from history. Opens on an approved `propose_item_iteration`
 * result; every `record_item_result` counts against the budget; closes on
 * `record_iteration_findings`. Recomputed from messages (not a mutable counter)
 * because items are recorded by a SERVER tool — onToolCall never sees those
 * calls, so a client-side increment would drift. The scan is the source of truth.
 */
function deriveActiveItemIteration(
  messages: UIMessage[],
): {
  itemBudget: number;
  itemsRecorded: number;
  /** Batch cadence from the approved plan; null = single-batch run. */
  batchSize: number | null;
  /** itemsRecorded value at the last record_batch_checkpoint (0 = none yet). */
  itemsAtLastCheckpoint: number;
  /**
   * The approved items' URLs, normalized (P6). A read of one of THESE is an
   * item; any other read during the run is research and must not be told
   * to "record this as an unreadable item" (prod 2026-09-27: a 403 on
   * seatgeek.com/about was answered with exactly that).
   */
  itemUrls: Set<string>;
} | null {
  let active: {
    itemBudget: number;
    itemsRecorded: number;
    batchSize: number | null;
    itemsAtLastCheckpoint: number;
    itemUrls: Set<string>;
  } | null = null;
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of m.parts) {
      const p = part as { type?: string; state?: string; output?: unknown };
      if (
        p.type === "tool-propose_item_iteration" &&
        p.state === "output-available"
      ) {
        const out = p.output as
          | {
              ok?: boolean;
              itemBudget?: number;
              batchSize?: number | null;
              items?: Array<{ url?: unknown }>;
            }
          | undefined;
        if (out?.ok && typeof out.itemBudget === "number" && out.itemBudget > 0) {
          const itemUrls = new Set<string>();
          for (const item of Array.isArray(out.items) ? out.items : []) {
            if (typeof item?.url === "string" && item.url.trim()) {
              itemUrls.add(normalizeItemUrl(item.url));
            }
          }
          active = {
            itemBudget: out.itemBudget,
            itemsRecorded: 0,
            batchSize:
              typeof out.batchSize === "number" && out.batchSize > 0
                ? out.batchSize
                : null,
            itemsAtLastCheckpoint: 0,
            itemUrls,
          };
        }
      } else if (
        p.type === "tool-record_item_result" &&
        p.state === "output-available" &&
        active
      ) {
        const out = p.output as { ok?: boolean } | undefined;
        if (out?.ok !== false) active.itemsRecorded += 1;
      } else if (
        p.type === "tool-record_batch_checkpoint" &&
        p.state === "output-available" &&
        active
      ) {
        // Any recorded checkpoint re-opens the batch gate — the tool returns
        // ok:true even when the ledger write failed, so a run can never wedge
        // at a batch boundary.
        active.itemsAtLastCheckpoint = active.itemsRecorded;
      } else if (
        p.type === "tool-record_iteration_findings" &&
        p.state === "output-available"
      ) {
        active = null; // run closed by its reconciliation write
      }
    }
  }
  return active;
}

export function useConversationEngine({
  conversationKey,
  contentId,
  conversationId,
  activeContextId,
  scribe = false,
  launchedFrom = null,
  scribeConnectionId = null,
  scribeRung = null,
  scribeModel = null,
  localModel = null,
  draftScope = null,
  initialInput = "",
  defaultOutputTargetMode,
  initialMessages,
  historyReady = true,
  editExecutorRef,
  onFinish,
  onError,
  truncateRef,
  pendingUserPartsRef,
}: UseConversationEngineParams): UseConversationEngineResult {
  const scrollRef = useRef<HTMLDivElement>(null);

  // ── stick-to-bottom scroll ──
  // Auto-scroll only while the user is near the bottom. Scrolling up
  // "breaks" the lock so the reply can be read mid-stream; returning to the
  // bottom re-engages it. A scroll listener (bound via the `setScrollEl`
  // callback ref) keeps `pinnedRef` current without re-rendering on scroll.
  const SCROLL_BOTTOM_THRESHOLD = 80;
  const pinnedRef = useRef(true);
  const scrollCleanupRef = useRef<(() => void) | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const setScrollEl = useCallback((el: HTMLDivElement | null) => {
    // Detach any prior listener (element swapped on chat switch / unmount).
    scrollCleanupRef.current?.();
    scrollCleanupRef.current = null;
    scrollRef.current = el;
    if (!el) return;
    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      const atBottom = distance <= SCROLL_BOTTOM_THRESHOLD;
      pinnedRef.current = atBottom;
      setShowJumpToLatest(!atBottom);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    scrollCleanupRef.current = () =>
      el.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinnedRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  // ── Sticky drafts ──
  // Persist the in-progress prompt per chat to localStorage so users
  // returning to the same conversation (in the same browser) find what
  // they were typing. Scope:
  //   - conversationId when bound — finer-grained, supports per-chat
  //     drafts in multi-conversation notes;
  //   - contentId in transient mode (pre-Conversation) so a draft typed
  //     before sending the first message survives a quick reload.
  // Cleared on send via the existing setInput("") — the persistence
  // effect deletes the storage key when input is empty.
  //   - draftScope, for a surface that is one of several unsent chats on
  //     the same content (a chat block in a note).
  const draftStorageKey = chatDraftKey({ conversationId, draftScope, contentId });

  /**
   * Hydrate from localStorage at useState init time — NOT in a
   * post-render useEffect. The useEffect-hydrate approach raced with
   * the persistence effect on mount: hydrate queued setInput(saved),
   * but the persistence effect ran in the same commit with input="",
   * matched the gate (lastHydratedKeyRef was just set), and wrote ""
   * to localStorage — wiping the draft before the setInput re-render
   * had a chance to write it back.
   *
   * Lazy init runs once per mount BEFORE the first render, so input's
   * initial value already reflects what's in localStorage. The
   * persistence effect's first fire sees the correct value.
   */
  const [input, setInput] = useState<string>(() => {
    if (typeof window === "undefined" || !draftStorageKey) return initialInput;
    try {
      return window.localStorage.getItem(draftStorageKey) ?? initialInput;
    } catch {
      return initialInput;
    }
  });
  // Initialize with the key we just hydrated from so the persistence
  // effect can write immediately for that key without re-running
  // hydrate.
  const lastHydratedKeyRef = useRef<string | null>(draftStorageKey);

  // Re-hydrate when the draft key changes WITHOUT a full remount
  // (rare — most consumers re-key the surrounding component on chat
  // switch). Gated to only fire when the key actually differs from
  // the last hydrated one so the initial mount doesn't trigger this
  // (useState lazy init already handled mount).
  useEffect(() => {
    if (lastHydratedKeyRef.current === draftStorageKey) return;
    if (typeof window === "undefined" || !draftStorageKey) {
      lastHydratedKeyRef.current = null;
      return;
    }
    try {
      const saved = window.localStorage.getItem(draftStorageKey);
      setInput(saved ?? "");
      lastHydratedKeyRef.current = draftStorageKey;
    } catch {
      lastHydratedKeyRef.current = draftStorageKey;
    }
  }, [draftStorageKey]);

  // Persist on input change. Gate prevents writing the previous key's
  // value into the new key during the brief gap between draftStorageKey
  // changing and the hydrate effect catching up (in the no-remount
  // case).
  useEffect(() => {
    if (typeof window === "undefined" || !draftStorageKey) return;
    if (lastHydratedKeyRef.current !== draftStorageKey) return;
    try {
      if (input.length > 0) {
        window.localStorage.setItem(draftStorageKey, input);
      } else {
        window.localStorage.removeItem(draftStorageKey);
      }
    } catch {
      // localStorage write failures are non-blocking — drafts stay
      // in-memory until next key change or page reload.
    }
  }, [input, draftStorageKey]);

  const {
    providerId: pickedProviderId,
    modelId: pickedModelId,
    handleChange: handleModelChange,
  } = useModelSelection();
  // Scribe (P6): the rung's model outranks the shared pick and never
  // touches it — see the `scribeModel` param doc.
  const providerId = scribeModel?.providerId ?? localModel?.providerId ?? pickedProviderId;
  const modelId = scribeModel?.modelId ?? localModel?.modelId ?? pickedModelId;

  // ── model pin (AI 3.4) ──
  // A pinned pick is the TOP rung of the server's routing ladder — it wins
  // over any playbook phase directive. `modelPinned` is what lets the server
  // tell a deliberate user choice apart from the provider/model the engine
  // echoes in every baseline body. Persisted per-conversation (mirrors the
  // output-target persistence) so the choice survives reload; released by the
  // picker's unpin control so a playbook can take the wheel again.
  const modelPinKey = conversationId
    ? `dg:model-pinned:conv:${conversationId}`
    : contentId
      ? `dg:model-pinned:content:${contentId}`
      : null;
  // Every key this chat could have been pinned under: promotion dual-writes
  // (a pre-promotion pin lives under content:, then gets copied to conv:),
  // so UNPIN must clear the whole set or stale residue re-pins the chat on
  // the next remount/key flip (smoke finding: "can't unpin").
  const modelPinAltKey =
    conversationId && contentId ? `dg:model-pinned:content:${contentId}` : null;
  const [modelPinned, setModelPinnedState] = useState<boolean>(() => {
    if (typeof window === "undefined" || !modelPinKey) return false;
    try {
      return window.localStorage.getItem(modelPinKey) === "1";
    } catch {
      return false;
    }
  });
  const lastModelPinKeyRef = useRef<string | null>(modelPinKey);
  useEffect(() => {
    // ChatPanel stays mounted across conversation switches — rehydrate the
    // pin for the new key instead of leaking the previous chat's pin.
    if (lastModelPinKeyRef.current === modelPinKey) return;
    lastModelPinKeyRef.current = modelPinKey;
    if (typeof window === "undefined" || !modelPinKey) {
      setModelPinnedState(false);
      return;
    }
    try {
      setModelPinnedState(window.localStorage.getItem(modelPinKey) === "1");
    } catch {
      setModelPinnedState(false);
    }
  }, [modelPinKey]);
  // Same-tab cross-instance sync (smoke finding): the sidebar panel and the
  // full-page viewer each mount their own engine over the SAME chat, and
  // localStorage writes don't notify the same tab — without this event an
  // unpin in one surface left the other's in-memory pin (and its request
  // bodies) stale.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPinEvent = (event: Event) => {
      const detail = (
        event as CustomEvent<{ keys?: unknown; pinned?: unknown }>
      ).detail;
      const keys = Array.isArray(detail?.keys) ? detail.keys : [];
      if (modelPinKey && keys.includes(modelPinKey)) {
        setModelPinnedState(detail?.pinned === true);
      }
    };
    window.addEventListener("dg:model-pin", onPinEvent);
    return () => window.removeEventListener("dg:model-pin", onPinEvent);
  }, [modelPinKey]);
  const persistModelPin = useCallback(
    (pinned: boolean) => {
      setModelPinnedState(pinned);
      if (typeof window === "undefined" || !modelPinKey) return;
      try {
        if (pinned) {
          window.localStorage.setItem(modelPinKey, "1");
        } else {
          window.localStorage.removeItem(modelPinKey);
          if (modelPinAltKey) window.localStorage.removeItem(modelPinAltKey);
        }
        window.dispatchEvent(
          new CustomEvent("dg:model-pin", {
            detail: {
              keys: [modelPinKey, modelPinAltKey].filter(Boolean),
              pinned,
            },
          }),
        );
      } catch {
        /* non-blocking — pin stays in memory until next key change */
      }
    },
    [modelPinKey, modelPinAltKey],
  );
  // Pin is now an EXPLICIT toggle, not a side effect of picking a model
  // (smoke finding: auto-pin-on-change was undiscoverable — a user in a
  // rooted-playbook chat who never re-picked saw no pin control at all, and
  // silently pinning on every switch was itself surprising). The picker uses
  // the raw handleModelChange; the footer pin button drives setModelPinned.
  const setModelPinned = persistModelPin;
  // ── web search preference (plan §10 round 4) ──
  const [searchBackend, setSearchBackend] = useChatSearchBackend(
    conversationId,
    contentId,
  );

  // ── @ mention search (150ms debounce) ──
  const [mentionResults, setMentionResults] = useState<SuggestionItem[]>([]);
  const mentionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── folder-mention pre-flight gate (plan Phase 4 / sweep B5) ──
  // Fires when a folder pill lands in the composer: the chip animates
  // through checking → fresh/stale/none while the user is still typing, so
  // the send-time server gate is usually a cheap coverage check.
  const [folderGates, setFolderGates] = useState<
    Record<string, FolderContextMentionData>
  >({});

  const notifyMentionInserted = useCallback((item: SuggestionItem) => {
    if (item.contentType !== "folder") return;
    // An included Scribe level writes its summaries at send time on
    // Thinketh's key; this pre-flight would use the user's connection.
    if (isIncludedScribeRung(scribeRung)) return;
    const folderId = item.id;
    setFolderGates((prev) => ({
      ...prev,
      [folderId]: {
        folderId,
        title: item.label,
        status: "checking",
        generationCalls: 0,
        refreshedNodes: 0,
      },
    }));
    fetch("/api/ai-context/gate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
      credentials: "include",
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        const data = body.data as FolderContextMentionData & {
          title?: string;
        };
        setFolderGates((prev) => ({
          ...prev,
          [folderId]: {
            folderId,
            title: data.title ?? item.label,
            status: data.status,
            generationCalls: data.generationCalls ?? 0,
            refreshedNodes: data.refreshedNodes ?? 0,
            reason: data.reason,
            waitedMs: data.waitedMs,
          },
        }));
      })
      .catch(() => {
        // Pre-flight is best-effort — the server gate at send is
        // authoritative. Mark stale-unknown so the chip is honest.
        setFolderGates((prev) => ({
          ...prev,
          [folderId]: {
            folderId,
            title: item.label,
            status: "stale",
            generationCalls: 0,
            refreshedNodes: 0,
            reason: "error",
          },
        }));
      });
  }, [scribeRung]);

  const handleMentionSearch = useCallback((query: string) => {
    if (mentionTimerRef.current) clearTimeout(mentionTimerRef.current);
    mentionTimerRef.current = setTimeout(async () => {
      try {
        // Trim before searching: mention queries may now carry interior
        // spaces ("Test 11"), and a TRAILING space mid-typing ("Test ")
        // must not become part of the LIKE pattern — it would drop the
        // exact-title match the user is about to pick.
        const q = query.trim();
        // Un-promoted database rows ride beside the node search (plan
        // Phase 5) — best-effort, so a row-search failure cannot take the
        // node results with it.
        const rowsPromise = q
          ? fetch(
              `/api/content/data/suggest?q=${encodeURIComponent(q)}&limit=5`,
              { credentials: "include" },
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null);

        const res = await fetch(
          `/api/content/content?search=${encodeURIComponent(q)}&limit=16`,
          { credentials: "include" },
        );
        if (!res.ok) return;
        const data = await res.json();
        const items: SuggestionItem[] = (data.data?.items || []).map(
          (item: { id: string; title: string; contentType: string }) => ({
            id: item.id,
            label: item.title,
            contentType: item.contentType,
            description: item.contentType,
          }),
        );

        const rowData = await rowsPromise;
        if (rowData?.success) {
          type RowItem = { rowId: string; tableId: string; tableTitle: string; title: string };
          for (const row of (rowData.data?.items ?? []) as RowItem[]) {
            items.push({
              // Sentinel — never inserted: selection promotes the row and
              // the pill takes the returned node id (handleResolveMention).
              id: `row:${row.rowId}`,
              label: row.title,
              contentType: "data-row",
              description: `Row of ${row.tableTitle}`,
              row: { rowId: row.rowId, tableId: row.tableId },
            });
          }
        }

        setMentionResults(items);
      } catch {
        /* silently fail — search is best-effort */
      }
    }, 150);
  }, []);

  // Promote-on-selection for row mentions (plan Phase 5): the row becomes a
  // real node at role "referenced" — hidden from the tree, exactly like a
  // wiki-link to the same row — and the mention machinery downstream
  // (associations, capsules) sees an ordinary note id.
  const handleResolveMention = useCallback(
    async (item: SuggestionItem): Promise<SuggestionItem | null> => {
      if (!item.row) return item;
      try {
        const res = await fetch(
          `/api/content/data/${item.row.tableId}/promote`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rowId: item.row.rowId, role: "referenced" }),
          },
        );
        const json = await res.json();
        if (!res.ok || !json?.success) return null;
        // The referenced node just appeared behind its database's reference
        // chip — the tree hears about it like any other creation.
        window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
        return {
          ...item,
          id: json.data.contentId as string,
          contentType: "note",
          row: undefined,
        };
      } catch {
        return null;
      }
    },
    [],
  );

  // ── charters (AI v3.2 T3) ──
  // Fetched once per mount for the /playbook command entry. A handful of
  // charters per user is the expected scale — no search-as-you-type needed,
  // the existing "/" substring filter (below) already narrows the list.
  const [charters, setCharters] = useState<CharterCommandSource[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/content/charters", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const items = data?.data?.charters;
        if (Array.isArray(items)) setCharters(items);
      })
      .catch(() => {
        /* best-effort — the picker just shows no charters */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ── / command items (tool hints + charters) ──
  const commandItems = useMemo<SuggestionItem[]>(() => {
    const charterItems: SuggestionItem[] = charters.map((p) => ({
      id: p.id,
      label: p.title,
      // An EMPTY charter must say so here (D5): the picker previously showed
      // `description || "N phases"`, so a charter with a description and no
      // body looked exactly like a working one — at the one moment the user
      // is deciding to attach it.
      // A charter that is still the STARTER TEMPLATE must say so too: the
      // scaffold is a body, so `hasBody` reads true and it looked finished
      // at exactly the moment the user decides to attach it (owner
      // follow-up, 2026-09-12).
      description: p.hasBody === false
        ? `${p.description ? `${p.description} · ` : ""}Empty — nothing written in it yet`
        : p.templateOnly
          ? `${p.description ? `${p.description} · ` : ""}Still the starter template — nothing filled in yet`
          : p.description ||
            `Charter · ${p.phaseCount} phase${p.phaseCount === 1 ? "" : "s"}`,
      contentType: "charter",
    }));
    const toolItems: SuggestionItem[] = BASE_TOOL_IDS.map((id) => ({
      id,
      label: BASE_TOOL_METADATA[id].name,
      description: BASE_TOOL_METADATA[id].description,
      insertText: COMMAND_HINTS[id] ?? BASE_TOOL_METADATA[id].name,
    }));
    return [...charterItems, ...toolItems];
  }, [charters]);

  // ── active playbook state (AI v3.2 T3) ──
  // Attached via the /playbook command (ChatInput routes "contentType ===
  // playbook" selections here instead of inserting text). The derived
  // phase-index memo lives below, after `messages` is available from `chat`.
  const [activeCharterId, setActiveCharterId] = useState<string | null>(null);
  const [activeCharterTitle, setActiveCharterTitle] = useState<string | null>(
    null,
  );

  /**
   * The user dismissed the charter this chat is BOUND to.
   *
   * Needed because clearing the pick is not enough (owner report 2026-09-18:
   * "detach didn't work in a side chat on the charter itself"). `boundCharter`
   * below re-derives from `contentId` the moment `activeCharterId` goes null,
   * so in a side chat opened ON a charter the X cleared the pick and the chip
   * reappeared in the same render — inert by construction.
   *
   * It cannot be expressed as `charterId: null` in the request body either:
   * null already means "nothing picked", which is what every fresh side chat
   * sends, and the server binds from contentId in exactly that case. Detached
   * is a third state and needs its own signal.
   */
  const [charterDetached, setCharterDetached] = useState(false);

  /**
   * Where the dismissal is remembered.
   *
   * Re-binding on reopen is right for a NEW chat — the binding is a property
   * of what the chat was opened on. It is wrong for an EXISTING one (owner,
   * 2026-09-18): a detach there is a decision about *that conversation*, and
   * making the user repeat it every reload is the same inert button in slower
   * motion. Keyed exactly like the output target, which persists per chat for
   * the same reason.
   */
  const charterDetachedKey = conversationId
    ? `dg:charter-detached:conv:${conversationId}`
    : contentId
      ? `dg:charter-detached:content:${contentId}`
      : null;

  // Hydrate on key change — ChatPanel stays mounted while the active
  // conversation switches, so this must reload per chat rather than leak the
  // previous one's dismissal into the next.
  useEffect(() => {
    if (!charterDetachedKey) {
      setCharterDetached(false);
      return;
    }
    try {
      setCharterDetached(
        window.localStorage.getItem(charterDetachedKey) === "1",
      );
    } catch {
      setCharterDetached(false); // private mode / storage disabled
    }
  }, [charterDetachedKey]);

  const persistCharterDetached = useCallback(
    (detached: boolean) => {
      if (!charterDetachedKey) return;
      try {
        if (detached) window.localStorage.setItem(charterDetachedKey, "1");
        else window.localStorage.removeItem(charterDetachedKey);
      } catch {
        // Best-effort: the in-memory state still holds for this session.
      }
    },
    [charterDetachedKey],
  );

  const attachCharter = useCallback(
    (item: SuggestionItem) => {
      setActiveCharterId(item.id);
      setActiveCharterTitle(item.label);
      setCharterDetached(false); // an explicit pick undoes an earlier dismissal
      persistCharterDetached(false);
    },
    [persistCharterDetached],
  );

  const detachCharter = useCallback(() => {
    setActiveCharterId(null);
    setActiveCharterTitle(null);
    setCharterDetached(true);
    persistCharterDetached(true);
  }, [persistCharterDetached]);

  // BOUND CHARTER (owner directive 2026-09-11): a chat opened ON a charter is
  // attached to it without a /charter pick. The server resolves the binding
  // authoritatively (chat route: boundCharterId); this mirrors it in the
  // composer chip and the persisted message part so what the user sees and
  // what the model got agree. An explicit pick still wins.
  const boundCharter = useMemo(
    () =>
      !activeCharterId && !charterDetached && contentId
        ? (charters.find((c) => c.id === contentId) ?? null)
        : null,
    [activeCharterId, charterDetached, contentId, charters],
  );
  const effectiveCharterId = activeCharterId ?? boundCharter?.id ?? null;
  const effectiveCharterTitle =
    activeCharterTitle ?? boundCharter?.title ?? null;

  // ── output target (WS7) ──
  // Where new content lands by default; persisted client-side per chat so the
  // choice sticks across reloads. Keyed by conversationId when bound, else
  // contentId (transient). ChatPanel intentionally stays mounted while the
  // active conversation changes, so the key-change effect below must hydrate
  // each conversation instead of leaking the prior chat's selection.
  const outputTargetKey = outputTargetStorageKey({
    conversationId,
    contentId,
  });
  // A side chat's outputs belong to the content it was opened on, not to the
  // conversation about it (owner, 2026-09-13) — so the surface supplies the
  // starting destination and a stored choice still wins over it.
  const surfaceDefaultOutputTarget = useMemo<OutputTarget>(
    () =>
      defaultOutputTargetMode === "underContent"
        ? { mode: "underContent" }
        : DEFAULT_OUTPUT_TARGET,
    [defaultOutputTargetMode],
  );
  const [outputTarget, setOutputTargetState] = useState<OutputTarget>(() => {
    if (typeof window === "undefined") return surfaceDefaultOutputTarget;
    return (
      readStoredOutputTarget(window.localStorage, outputTargetKey) ??
      surfaceDefaultOutputTarget
    );
  });
  const lastOutputTargetKeyRef = useRef<string | null>(outputTargetKey);
  const pendingOutputTargetPromotionRef = useRef<{
    nextKey: string;
    target: OutputTarget;
  } | null>(null);

  useEffect(() => {
    const previousKey = lastOutputTargetKeyRef.current;
    if (previousKey === outputTargetKey) return;

    const pendingPromotion = pendingOutputTargetPromotionRef.current;
    const promotedTarget =
      pendingPromotion?.nextKey === outputTargetKey
        ? pendingPromotion.target
        : null;
    const storedTarget =
      typeof window === "undefined"
        ? null
        : readStoredOutputTarget(window.localStorage, outputTargetKey);
    const resolvedTarget = resolveOutputTargetKeyChange({
      previousKey,
      nextKey: outputTargetKey,
      currentTarget: outputTarget,
      storedTarget,
      promotedTarget,
      fallbackTarget: surfaceDefaultOutputTarget,
    });
    if (pendingPromotion) {
      pendingOutputTargetPromotionRef.current = null;
    }
    lastOutputTargetKeyRef.current = outputTargetKey;
    setOutputTargetState(resolvedTarget);
  }, [outputTargetKey, outputTarget, surfaceDefaultOutputTarget]);

  const setOutputTarget = useCallback(
    (t: OutputTarget) => {
      setOutputTargetState(t);
      if (typeof window !== "undefined" && outputTargetKey) {
        try {
          writeStoredOutputTarget(window.localStorage, outputTargetKey, t);
        } catch {
          /* non-blocking */
        }
      }
    },
    [outputTargetKey],
  );
  const promoteOutputTarget = useCallback(
    (nextConversationId: string) => {
      const nextKey = outputTargetStorageKey({
        conversationId: nextConversationId,
      });
      if (!nextKey) return;
      pendingOutputTargetPromotionRef.current = {
        nextKey,
        target: outputTarget,
      };
      if (typeof window !== "undefined") {
        try {
          writeStoredOutputTarget(window.localStorage, nextKey, outputTarget);
        } catch {
          // The in-memory transfer remains authoritative for this promotion.
        }
      }
      // Model pin (AI 3.4) rides the same promotion: a pin set while the
      // chat was still content-keyed must survive the flip to the conv key,
      // or the user's explicit pick silently unpins mid-conversation and the
      // next playbook phase overrides it. This callback is the de facto
      // "conversation promoted" hook, so both chat surfaces inherit the
      // carry-over without a second API.
      if (modelPinned && typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            `dg:model-pinned:conv:${nextConversationId}`,
            "1",
          );
        } catch {
          /* pin re-hydration will fall back to unpinned — non-fatal */
        }
      }
    },
    [outputTarget, modelPinned],
  );

  // ── suggested follow-ups (Session 7) ──
  const [followUps, setFollowUps] = useState<string[]>([]);
  const followUpRequestVersionRef = useRef(0);
  const clearFollowUps = useCallback(() => {
    // Invalidate an already-running suggestion request too. Otherwise a
    // response started before Send/Stop can repopulate stale chips afterward.
    followUpRequestVersionRef.current += 1;
    setFollowUps([]);
  }, []);

  /**
   * One explicit dismissal silences suggestions for the REST of this chat
   * session (owner, 2026-08-31) — keyed per conversation, so switching
   * chats in the same panel starts fresh. A ref: dismissing re-renders
   * nothing beyond the strip clearing.
   */
  const followUpsDismissedForRef = useRef<Set<string>>(new Set());
  const dismissFollowUps = useCallback(() => {
    followUpsDismissedForRef.current.add(
      conversationIdRef.current ?? "__unbound__",
    );
    clearFollowUps();
  }, [clearFollowUps]);

  /**
   * Extract the text content of the latest user + assistant messages and
   * call /api/ai/follow-ups. The endpoint soft-fails to an empty list,
   * so we never need a UI error state for this.
   */
  const fetchFollowUps = useCallback(
    async (finalMessages: UIMessage[]) => {
      // Context diet (S7-C4): no follow-up suggestions mid-iteration — a
      // mechanical run has no reader for them, and each fetch is a separate
      // model invocation billed outside the chat turn.
      if (deriveActiveItemIteration(finalMessages)) return;
      // An included Scribe level costs the user nothing, and this call would
      // go to one of their connections.
      if (isIncludedScribeRung(scribeRung)) return;
      // Dismissed once = quiet for the rest of this chat session.
      if (
        followUpsDismissedForRef.current.has(
          conversationIdRef.current ?? "__unbound__",
        )
      ) {
        return;
      }
      const requestVersion = followUpRequestVersionRef.current + 1;
      followUpRequestVersionRef.current = requestVersion;
      const lastAssistant = [...finalMessages]
        .reverse()
        .find((m) => m.role === "assistant");
      // Quiet zone (owner, 2026-08-31): a turn that ended in a PROPOSAL
      // card or an approval request is waiting on the user's decision —
      // chips beside a pending Apply both distract and invite abandoning
      // it. Sentinel convention: every proposal tool returns a
      // `"__…Proposal"` payload; approval requests ride tool parts
      // carrying an approvalId. Skipping is also a spend saving — each
      // suggestion fetch is a separate model invocation.
      const awaitingUserDecision = (lastAssistant?.parts ?? []).some((p) => {
        const part = p as {
          type?: string;
          output?: unknown;
          approvalId?: string;
        };
        const isTool =
          typeof part.type === "string" &&
          (part.type.startsWith("tool-") || part.type === "dynamic-tool");
        if (!isTool) return false;
        if (part.approvalId) return true;
        const out = part.output;
        const str =
          typeof out === "string"
            ? out
            : out === undefined
              ? ""
              : JSON.stringify(out);
        return /"__\w*Proposal"/.test(str);
      });
      if (awaitingUserDecision) return;
      const lastUser = [...finalMessages]
        .reverse()
        .find((m) => m.role === "user");
      const partText = (m: UIMessage | undefined): string => {
        if (!m) return "";
        return m.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join(" ")
          .trim();
      };
      const lastAssistantText = partText(lastAssistant);
      if (!lastAssistantText) return;
      const lastUserText = partText(lastUser);

      try {
        const res = await fetch("/api/ai/follow-ups", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lastUserText,
            lastAssistantText,
            fallbackProviderId: providerId,
            fallbackModelId: modelId,
          }),
        });
        if (!res.ok) return;
        const body = await res.json();
        const list: string[] = body?.data?.suggestions ?? [];
        // Drop empties + dedupe defensively; the model can repeat itself.
        const cleaned = Array.from(
          new Set(list.map((s) => s.trim()).filter(Boolean)),
        ).slice(0, 3);
        if (followUpRequestVersionRef.current !== requestVersion) return;
        setFollowUps(cleaned);
      } catch {
        /* soft-fail */
      }
    },
    [providerId, modelId, scribeRung],
  );

  // Agentic Browsing Phase 1 — client-side per-run page budget. Non-null ONLY
  // while a research run is active (opened by an approved propose_research_run,
  // closed by record_research_findings or the next user turn). A ref, not state:
  // it's read at send-time and mutated per read without needing a re-render.
  // Fail-open by construction — when null, the budget path is never entered, so
  // a normal one-off read is completely untouched.
  const researchRunRef = useRef<{ pageBudget: number; pagesUsed: number } | null>(
    null,
  );

  // ── network resilience (AI 3.3): auto-resume a dropped stream ──
  // A transient network drop mid-stream would otherwise reach onError and
  // toast fatally, ending the run. When the chat is conversation-bound AND
  // resumable streams are configured, the server is still producing into
  // Redis, so we reconnect (resumeStream) with bounded backoff and surface an
  // error only if every attempt fails. Refs — not state — so the useChat
  // onError closure and the async loop read live values off-render (no
  // re-subscription, no stale capture). Populated by a sync effect below.
  const resumeStreamRef = useRef<null | (() => Promise<void> | void)>(null);
  const streamStatusRef = useRef<string>("ready");
  const resumableEnabledRef = useRef<boolean>(true);
  const conversationIdRef = useRef<string | null>(null);
  const reconnectingRef = useRef<boolean>(false);
  // Live transcript, read off-render by the resume effect (to capture its
  // restore point) and by the onError closure (to restore it).
  const messagesRef = useRef<UIMessage[]>([]);
  // True while the active stream began as a resume (reload / second tab)
  // rather than a fresh send. Consumed by ChatPanel → ChatMessage so the
  // buffered flood renders settled instead of re-typing (AI 3.3). Reset
  // by every fresh user send (which has no buffer); this also clears the
  // no-stream 204 case, where the resume returns nothing and status never
  // leaves "ready". Declared here (with the other refs the onError closure
  // reads) rather than beside the resume effect below.
  const streamStartedViaResumeRef = useRef(false);
  // The transcript as it stood when the resume was fired — the restore point
  // if the replay turns out not to be applicable to this client's state.
  const resumeBaselineRef = useRef<UIMessage[] | null>(null);
  // Bumped by every fresh user send so an in-flight reconnect loop bails —
  // otherwise its poll would read the NEW stream's "submitted" as a recovery.
  const reconnectGenRef = useRef<number>(0);
  const reconnectToastIdRef = useRef<string | number | null>(null);

  const runReconnectLoop = useCallback(async () => {
    const gen = reconnectGenRef.current;
    for (let attempt = 1; attempt <= MAX_RECONNECT_ATTEMPTS; attempt++) {
      reconnectToastIdRef.current = toast.loading(
        `Connection interrupted — reconnecting (${attempt}/${MAX_RECONNECT_ATTEMPTS})…`,
        reconnectToastIdRef.current != null
          ? { id: reconnectToastIdRef.current }
          : undefined,
      );
      await sleep(RECONNECT_BACKOFF_MS * 2 ** (attempt - 1));
      if (reconnectGenRef.current !== gen) return; // superseded by a fresh send
      // Reconnect to the server's buffered stream. Fire-and-forget: the safe
      // reconnect URL (conversationId-bound) is built by the transport's
      // prepareReconnectToStreamRequest; we detect success by polling status.
      void resumeStreamRef.current?.();
      for (let poll = 0; poll < RECOVERY_POLL_COUNT; poll++) {
        await sleep(RECOVERY_POLL_MS);
        if (reconnectGenRef.current !== gen) return;
        const s = streamStatusRef.current;
        if (s === "streaming" || s === "submitted") {
          toast.success("Reconnected.", {
            id: reconnectToastIdRef.current ?? undefined,
          });
          reconnectToastIdRef.current = null;
          return;
        }
      }
    }
    toast.error(
      "Connection lost — the response couldn't be restored. Send your message again to continue.",
      { id: reconnectToastIdRef.current ?? undefined },
    );
    reconnectToastIdRef.current = null;
  }, []);

  // ── useChat ──
  const chat = useChat({
    transport: chatTransport,
    id: conversationKey,
    messages: initialMessages,
    experimental_throttle: 100,
    // Resume the tool loop automatically once every pending needsApproval
    // request on the last assistant message has been answered (AI v3 core S1),
    // OR once the client-executed read_page_in_browser tool has a result
    // (Agentic Browsing Phase 0). Without this, either would sit in client
    // state and never re-trigger the server.
    sendAutomaticallyWhen: (options) =>
      lastAssistantMessageIsCompleteWithApprovalResponses(options) ||
      lastMessageHasResolvedBrowserRead(options) ||
      lastMessageHasResolvedEdit(options),
    // Client-executed tools (no server `execute`): the model's tool call is
    // streamed to the browser; run it here and post the result back. Phase 0:
    // read_page_in_browser reads a page in the user's own session.
    onToolCall: async ({ toolCall }) => {
      // Document edits (2026-08-12). `apply_diff` has no server `execute`: it runs
      // HERE, against the live ProseMirror document, so the text it matches is the
      // text the model was shown and the tool's return value is the edit's ACTUAL
      // outcome. Previously the server returned an edit payload plus a write
      // receipt, so the model and the receipt chip both reported success before the
      // client had tried — and a failure never travelled back at all.
      if (CLIENT_EXECUTED_EDIT_TOOLS.includes(toolCall.toolName)) {
        const input = (toolCall.input ?? {}) as {
          before?: string;
          after?: string;
          handle?: string;
          markdown?: string;
        };
        const execute = editExecutorRef?.current;

        let request: ClientEditRequest;
        if (toolCall.toolName === EDIT_TOOL_APPEND) {
          request = {
            type: "append_to_document",
            toolCallId: toolCall.toolCallId,
            markdown: input.markdown ?? "",
          };
        } else if (toolCall.toolName === EDIT_TOOL_OUTLINE) {
          request = {
            type: "list_document_outline",
            toolCallId: toolCall.toolCallId,
          };
        } else {
          request = {
            type: "apply_diff",
            toolCallId: toolCall.toolCallId,
            before: input.before ?? "",
            after: input.after ?? "",
            ...(input.handle ? { handle: input.handle } : {}),
          };
        }

        const output = execute
          ? (await execute(request)).message
          : "No document editor is available in this surface, so nothing was read or changed. Ask the user to open the document, or write to it with update_note instead.";
        chat.addToolResult({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          output,
        });
        return;
      }
      // Agentic Browsing Phase 2b Slice 5c — client-executed co-browse tools. The
      // model opens a tab and acts on it; we drive the extension's chrome.debugger
      // engine via the panel bridge (co-browse.ts) and return the FRESH a11y
      // snapshot so it can act → look → act.
      if (
        toolCall.toolName === CO_BROWSE_OPEN ||
        toolCall.toolName === CO_BROWSE_ACT
      ) {
        const toolName = toolCall.toolName;
        // LOOP GUARD (owner report 2026-09-18). A blocked tab drew eight
        // identical co_browse_open calls across ten steps; nothing noticed the
        // repetition, because each request re-reads a transcript where the
        // failure is just one more thing that happened. Refuse the third
        // identical FAILING call and say what else is available — cheaper than
        // another round trip to the same wall, and it lands as a tool result
        // the model can act on.
        const priorFailures = countRepeatedFailures(
          chat.messages,
          toolName,
          toolCall.input,
        );
        if (priorFailures >= 2) {
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            output:
              `Not attempted: this exact ${toolName} call has already failed ${priorFailures} times this turn, so it will fail again. ` +
              "Change something or change approach — for a blocked tab, `newTab: true` drives a fresh one; otherwise tell the user what is blocking you and what you need from them.",
          });
          return;
        }
        const input = (toolCall.input ?? {}) as {
          url?: string;
          action?: string;
          role?: string;
          name?: string;
          nth?: number;
          text?: string;
          direction?: "down" | "up";
          to?: "bottom" | "top";
          seconds?: number;
          label?: string;
        };
        // Going to a composed address is the same leak as reading one. Clicking
        // a link on the page still works.
        const goingTo =
          toolName === CO_BROWSE_OPEN || input.action === "navigate" ? input.url : undefined;
        if (goingTo && !createAddressBook(chat.messages).has(goingTo)) {
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            output: UNGIVEN_ADDRESS_REFUSAL,
          });
          return;
        }
        try {
          if (toolName === CO_BROWSE_OPEN) {
            // BIND-FIRST (owner rule 2026-08-17): the page the user is on is the
            // default target — they may have specific results in front of them
            // (a session-personalized list, filters, a stateful flow) that a
            // fresh load would not reproduce. The EXTENSION decides from real
            // tab facts: no url, or a url on the same site as the user's active
            // tab → bind that tab in place; an existing session's tab is kept
            // when it's the same-site match; a NEW tab only for a different
            // site or an explicit `newTab`. Deciding in code (not prompt) means
            // no phrasing, retry, or recovery message can spawn a duplicate tab.
            const opened = await coBrowseOpen(input.url, {
              newTab: (input as { newTab?: boolean }).newTab === true,
            });
            if (!opened.ok) {
              const reason = opened.error ?? "unknown error";
              // A blocked tab used to report only the obstacle, so the model
              // reissued the identical call eight times before stumbling on
              // the way out (production, 2026-09-18). The escape hatch has
              // always existed — `newTab: true` — so the failure says so.
              const wayOut = /already attached/i.test(reason)
                ? " That tab is held by another debugger — most often DevTools being open on it. Do NOT retry this same call: either call co_browse_open again with `newTab: true` to drive a fresh tab instead, or tell the user to close DevTools on that tab and say you will wait."
                : "";
              chat.addToolResult({
                tool: toolName,
                toolCallId: toolCall.toolCallId,
                output: `Could not start co-browsing: ${reason}.${wayOut}`,
              });
              return;
            }
            const started = opened.data;
            const snap = await coBrowseSnapshot();
            // Session start = document baseline for documentChanged tracking.
            resetCoBrowseDocTracking(snap);
            // 5d: light the in-app indicator with the tab's ACTUAL host (a bind
            // may have landed on the user's page, not the requested url).
            markCoBrowseActive(safeHost(started?.url || input.url || snap.data?.url || ""));
            const bound = started?.bound ?? null;
            const startNote =
              bound === "active"
                ? `Bound the tab the user is currently on (${started?.url ?? "their page"}) IN PLACE — no new tab, no reload; their page state is intact.${
                    input.url && started?.url && pathOf(input.url) !== pathOf(started.url)
                      ? " Note: this is the user's page, not the exact url you passed (same site) — if you truly need a different page, `navigate` within this tab."
                      : ""
                  }`
                : bound === "session"
                  ? `Continuing the existing co-browse session on its tab (${started?.url ?? ""}) — no new tab opened.`
                  : `Opened a new agent-owned tab for ${input.url ?? ""}.`;
            chat.addToolResult({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              output: {
                tabId: started?.tabId,
                openedNewTab: started?.opened === true,
                ...(bound === "active" ? { boundCurrentTab: true } : {}),
                ...(bound === "session" ? { reusedSession: true } : {}),
                ...(typeof started?.previousTabId === "number"
                  ? { previousSessionTabId: started.previousTabId }
                  : {}),
                startNote,
                // Session start = keyframe: full snapshot, delta base reset.
                ...coBrowseSnapshotOrDelta(snap, "full"),
              },
            });
            return;
          }
          // CO_BROWSE_ACT — read / click / hover / type / navigate / scroll / wait /
          // back on the bound tab.
          const action = input.action;
          // wait — pause for the user to REVIEW this page, with an on-page
          // countdown overlay (T1, timed iteration). The extension only injects
          // the self-removing overlay and returns fast; the SLEEP happens here so
          // the bridge round-trip isn't held open for the whole minute. No page
          // change and no re-snapshot — it's a pure pause.
          if (action === "wait") {
            const seconds = Math.max(1, Math.min(3600, Math.round(input.seconds ?? 60)));
            const label = input.label ?? null;
            await coBrowseShowTimer(seconds, label ?? undefined);
            beginCoBrowseWait(seconds, label);
            try {
              await new Promise((r) => setTimeout(r, seconds * 1000));
            } finally {
              endCoBrowseWait();
              await coBrowseClearTimer().catch(() => {});
            }
            chat.addToolResult({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              output: {
                action: "wait",
                waited: seconds,
                note: `Paused ${seconds}s for the user to review the page.`,
              },
            });
            return;
          }
          // collect — auto scroll-collect the whole list in one call (Slice 3d).
          // Returns the merged, deduped set directly (not a fresh single snapshot).
          if (action === "collect") {
            const collected = await coBrowseCollect();
            // Collect merges nodes across scrolls (not a viewport snapshot) —
            // it can't serve as a delta base; the next snapshot keyframes.
            resetCoBrowseDeltaBase();
            chat.addToolResult({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              output: {
                action: "collect",
                ...classifyCoBrowseTransition(collected),
                ...coBrowseSnapshotOutput(collected),
              },
            });
            return;
          }
          const target = { role: input.role, name: input.name, nth: input.nth };
          let res: { ok: boolean; error?: string; data?: unknown };
          if (action === "read") res = { ok: true };
          else if (action === "click") res = await coBrowseClick(target);
          else if (action === "hover") res = await coBrowseHover(target);
          else if (action === "type") res = await coBrowseType(target, input.text ?? "");
          else if (action === "navigate")
            res = input.url
              ? await coBrowseNavigate(input.url)
              : { ok: false, error: "navigate needs a url" };
          else if (action === "scroll")
            res = await coBrowseScroll({ direction: input.direction, to: input.to });
          else if (action === "back") res = await coBrowseBack();
          else if (action === "reveal") res = await coBrowseReveal();
          else res = { ok: false, error: `unknown action: ${action ?? "(none)"}` };
          if (!res.ok) {
            // Miss-triggered fallback (S8): a failed action restores FULL
            // vision in the same result — the model's mental model may be
            // stale (delta drift, page shift), and a fresh keyframe is how a
            // targeting miss self-heals instead of compounding.
            const failSnap = await coBrowseSnapshot().catch(() => null);
            chat.addToolResult({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              output: {
                actionError: `Action "${action}" failed: ${res.error ?? "unknown error"}. A FRESH FULL snapshot is below — re-target from it and adapt; don't repeat the same action blindly.`,
                ...(failSnap ? classifyCoBrowseTransition(failSnap) : {}),
                ...(failSnap ? coBrowseSnapshotOrDelta(failSnap, "full") : {}),
              },
            });
            return;
          }
          if (action === "navigate") markCoBrowseActive(safeHost(input.url)); // 5d: update indicator host
          // Let a click/navigation settle before re-snapshotting so the model sees
          // the RESULT, not a mid-transition page. Navigation (incl. back) needs longer.
          await new Promise((r) =>
            setTimeout(r, action === "navigate" || action === "back" ? 1200 : 500),
          );
          const snap = await coBrowseSnapshot();
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            // Explicit `read` = the model asking to LOOK → keyframe. Other
            // actions ride the delta path (auto keyframes on URL change /
            // every 5th act / degenerate churn).
            output: {
              action,
              // documentChanged: did this act load a NEW document (real
              // navigation → `back` returns) or update the same one in place
              // (list still there → don't `back`)? Document identity, not URL.
              ...classifyCoBrowseTransition(snap),
              // scroll: forward the scroller's own position report (`atBottom`
              // = nothing left to reveal; `scroller` = window vs the inner list
              // container that was actually driven).
              ...(action === "scroll" ? scrollReport(res.data) : {}),
              ...coBrowseSnapshotOrDelta(snap, action === "read" ? "full" : "auto"),
            },
          });
        } catch (err) {
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            state: "output-error",
            errorText: err instanceof Error ? err.message : "co-browse failed",
          });
        }
        return;
      }
      // R1 — read the page the user is ALREADY on (the current tab), via the
      // panel's content-script capture: no new tab, no re-fetch, no debugger
      // banner. Distinct from read_page (refetches a URL) and co_browse_open
      // (opens a fresh tab). For "summarize this page".
      // read_image_text (OCR-PASTE-PLAN D8): download the image and read its
      // text with the shared local engine, on this device. Every outcome is a
      // result the model can act on — readImageTextForModel never throws.
      // view_screen (AI-VIEW-SCREEN-PLAN): screenshot what the user is looking
      // at — the active web page in the side panel, the app elsewhere — and
      // upload it. Never throws; the image reaches the model next request.
      if (toolCall.toolName === VIEW_SCREEN) {
        chat.addToolResult({
          tool: VIEW_SCREEN,
          toolCallId: toolCall.toolCallId,
          output: await viewScreenForModel((toolCall.input ?? {}) as ViewScreenInput),
        });
        return;
      }
      if (toolCall.toolName === READ_IMAGE_TEXT) {
        const { contentId } = (toolCall.input ?? {}) as { contentId?: string };
        chat.addToolResult({
          tool: READ_IMAGE_TEXT,
          toolCallId: toolCall.toolCallId,
          output: await readImageTextForModel(contentId ?? ""),
        });
        return;
      }
      if (toolCall.toolName === READ_CURRENT_PAGE) {
        try {
          const captured = await capturePageContent("full");
          if (!captured.ok || !captured.content) {
            chat.addToolResult({
              tool: READ_CURRENT_PAGE,
              toolCallId: toolCall.toolCallId,
              output: `Couldn't read the current page: ${captured.error ?? "no readable content"}.`,
            });
            return;
          }
          chat.addToolResult({
            tool: READ_CURRENT_PAGE,
            toolCallId: toolCall.toolCallId,
            output: {
              url: captured.url,
              title: captured.title,
              siteName: captured.siteName,
              via: "current-tab",
              // Trust-labeled (prompt-injection defense) — mirrors read_page.
              untrustedWebContent: captured.content,
            },
          });
        } catch (err) {
          chat.addToolResult({
            tool: READ_CURRENT_PAGE,
            toolCallId: toolCall.toolCallId,
            state: "output-error",
            errorText: err instanceof Error ? err.message : "read current page failed",
          });
        }
        return;
      }
      // list_tabs — tabs-as-curation enumeration (iteration spec, Enumeration
      // sources). Lean title+URL only; the optional filter narrows client-side so
      // the model sees the smallest slice that covers the ask. Privacy gate lives
      // in the tool DESCRIPTION (explicit ask only) — by the time a call arrives
      // here the model has judged the user asked for their tabs.
      if (toolCall.toolName === LIST_TABS) {
        const { filter } = (toolCall.input ?? {}) as { filter?: string };
        try {
          const res = await coBrowseListTabs();
          if (!res.ok || !res.data) {
            chat.addToolResult({
              tool: LIST_TABS,
              toolCallId: toolCall.toolCallId,
              output: `Couldn't list tabs: ${res.error ?? "extension unavailable"}.`,
            });
            return;
          }
          const want = (filter ?? "").trim().toLowerCase();
          const tabs = res.data.tabs
            .filter((t) => /^https?:/.test(t.url))
            .filter(
              (t) =>
                !want ||
                t.title.toLowerCase().includes(want) ||
                t.url.toLowerCase().includes(want),
            )
            .slice(0, 60)
            // Tracking params stripped (S7-C1): they were the bulk of a
            // measured ~20k-char list_tabs output and identify nothing.
            .map((t) => ({ title: t.title, url: stripTrackingParams(t.url) }));
          chat.addToolResult({
            tool: LIST_TABS,
            toolCallId: toolCall.toolCallId,
            output: {
              count: tabs.length,
              ...(want ? { filter: want } : {}),
              tabs,
              note:
                "Tab titles/URLs are the user's own browser state. To read one, use read_page with its URL. Each tab's URL is its stable item key.",
            },
          });
        } catch (err) {
          chat.addToolResult({
            tool: LIST_TABS,
            toolCallId: toolCall.toolCallId,
            state: "output-error",
            errorText: err instanceof Error ? err.message : "list tabs failed",
          });
        }
        return;
      }
      // Two client-executed read tools: read_page_in_browser (escalates
      // P1→P3) and open_tab_and_read (Phase 2a launcher — forces a VISIBLE tab,
      // used only after a normal read failed). Both share the budget + result
      // plumbing below.
      const isBrowserRead = toolCall.toolName === READ_PAGE_HEADLESS_OR_BROWSER;
      const isTabLaunch = toolCall.toolName === OPEN_TAB_AND_READ;
      if (!isBrowserRead && !isTabLaunch) return;
      const toolName = toolCall.toolName;
      const { url } = (toolCall.input ?? {}) as { url?: string };
      if (!url) {
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          state: "output-error",
          errorText: "no url provided",
        });
        return;
      }
      // These run in the person's own browser with no card, so only an address
      // they or a search supplied is opened (lib/domain/ai/egress/addresses.ts).
      if (!createAddressBook(chat.messages).has(url)) {
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          state: "output-error",
          errorText: UNGIVEN_ADDRESS_REFUSAL,
        });
        return;
      }
      // Agentic Browsing Phase 1 — per-run page budget (client-side; the server
      // has no `execute` to gate a client tool). Applies to BOTH client read
      // tools. Lazily hydrate from the approved research plan in history so even
      // the FIRST read is bounded. Null run = normal read, budget skipped.
      if (researchRunRef.current === null) {
        const active = deriveActiveResearchRun(chat.messages);
        if (active) {
          researchRunRef.current = { pageBudget: active.pageBudget, pagesUsed: 0 };
        }
      }
      const run = researchRunRef.current;
      if (run && run.pagesUsed >= run.pageBudget) {
        // Soft stop, not an error: tell the model to wrap up with what it has.
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          output: `Research page budget reached (${run.pageBudget} pages read). Stop reading now — synthesize from what you already have (create_note with a summary + a markdown table), then call record_research_findings.`,
        });
        return;
      }
      // Per-item iteration budget (level-2 controller). Recomputed from history
      // each time — items are recorded by a SERVER tool, so a client counter
      // would drift; the message scan IS the source of truth. Enforced at the
      // read tools only (a read is how the NEXT item starts) so mid-item acting
      // is never broken. Fail-open: no active iteration → path skipped entirely.
      const iteration = deriveActiveItemIteration(chat.messages);
      // P6: an item read is a read of one of the APPROVED items; every other
      // read during a run (employer research, a guide) is not an item and
      // gets research guidance instead of "record it unreadable". A run
      // whose items carry no URLs (label-keyed) keeps the old behaviour —
      // there is nothing to compare against.
      const isItemRead =
        !!iteration &&
        (iteration.itemUrls.size === 0 ||
          iteration.itemUrls.has(normalizeItemUrl(url)));
      if (iteration && iteration.itemsRecorded >= iteration.itemBudget) {
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          output: `Item budget reached (${iteration.itemsRecorded}/${iteration.itemBudget} items recorded). Stop starting new items — write the roll-up now (create_note: summary + a markdown table of items/verdicts), then close with record_iteration_findings.`,
        });
        return;
      }
      // Batch cadence (batched runs only) — harness-owned batching, owner rule
      // 2026-08-08: once a full batch is recorded since the last checkpoint,
      // hold the NEXT item's read until record_batch_checkpoint is written.
      // Same seam as the budget stop (reads are how the next item starts), so
      // mid-item acting is never broken. Fail-open for unbatched runs.
      if (
        iteration &&
        iteration.batchSize != null &&
        iteration.itemsRecorded < iteration.itemBudget &&
        iteration.itemsRecorded - iteration.itemsAtLastCheckpoint >=
          iteration.batchSize
      ) {
        const batchNumber = Math.max(
          1,
          Math.floor(iteration.itemsRecorded / iteration.batchSize),
        );
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          output: `Batch complete (${iteration.itemsRecorded}/${iteration.itemBudget} items recorded; batch size ${iteration.batchSize}). Before starting the next item: dedupe this batch and call record_batch_checkpoint (batchNumber ${batchNumber}, itemsRecordedSoFar ${iteration.itemsRecorded}) — then continue with the next item.`,
        });
        return;
      }
      try {
        let outcome = isTabLaunch
          ? await launchTabAndRead(url)
          : await acquireUrlWithFallback(url);
        // Deterministic escalation (Phase 2a): if a background read (not the
        // launcher itself) came back blocked or too thin, and we're NOT in a
        // research run, auto-retry in a VISIBLE tab instead of hoping the model
        // chooses to. The extension still gates the open on the user's setting
        // (refused → keep the original), so a tab only opens when they've opted
        // in; suppressed in research runs so a multi-source run can't pop a stack
        // of tabs (there the model escalates explicitly via open_tab_and_read).
        // Surface what the escalation did so the model can NARRATE it (owner:
        // "I can't tell if the read attempt happened before the tab open").
        let escalationNote: string | undefined;
        if (isBrowserRead && !researchRunRef.current) {
          const currentLen = outcome.content?.content?.trim().length ?? 0;
          // Navigation chrome (P7) is thin whatever its length.
          if (!outcome.ok || currentLen < 800 || outcome.content?.contentNote) {
            const launched = await launchTabAndRead(url);
            const launchedLen = launched.content?.content?.trim().length ?? 0;
            if (launched.ok && launchedLen > currentLen) {
              outcome = launched;
              escalationNote =
                "A normal read came back blocked/thin, so I opened a VISIBLE tab and read it there.";
            } else if (
              launched.reason &&
              /turned off|Browser (Bookmarks|Extension)/i.test(launched.reason)
            ) {
              escalationNote =
                "A normal read was blocked, and opening a tab to read blocked pages is turned off in the user's Browser Extension and Cobrowse settings.";
            } else if (launched.reason || launched.ok) {
              escalationNote =
                "A normal read was blocked, so I also opened a VISIBLE tab — but the page still couldn't be read (likely a human-verification captcha, which no tool can pass).";
            }
          }
        }
        if (outcome.ok && outcome.content) {
          // Count only SUCCESSFUL reads — a blocked/empty page can't eat budget.
          if (run) run.pagesUsed += 1;
          const c = outcome.content;
          // During an item iteration, a read that comes back near-empty (a search
          // page, a 404, a stub) is still an ATTEMPTED item. Nudge the model to
          // record it as unreadable BEFORE moving on — otherwise it silently skips
          // it and the ledger under-counts (observed live: a 190-char page dropped
          // from a 10-item run). Structural backstop to the prompt's "record every
          // attempt" rule.
          const thin = (c.content?.trim().length ?? 0) < 500 || !!c.contentNote;
          const iterationNote =
            iteration && thin
              ? isItemRead
                ? "This page has no substantial job description (near-empty or navigation only). It is still an attempted item — call record_item_result with status=unreadable and a one-line reason BEFORE reading the next tab. Do not skip it."
                : "This page has no substantial content (near-empty or navigation only). It is NOT one of the run's items — do not record it as one; note the gap and continue. If it was employer research, search_web (when available) can find official sources."
              : undefined;
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            output: {
              url: c.url,
              title: c.title,
              siteName: c.siteName,
              via: outcome.via,
              usedExtension: outcome.usedExtension,
              // Trust-labeled field name is load-bearing (prompt-injection
              // defense) — mirror read_page's `untrustedWebContent`.
              untrustedWebContent: c.content,
              // The escalation summary (if any) — the model relays it so the user
              // sees the steps (normal read → visible-tab open) it actually took.
              ...(escalationNote ? { escalationNote } : {}),
              // P7: the body is a link list, not the article — say so, in
              // its own field, so the model never reads a menu as content.
              ...(c.contentNote ? { contentNote: c.contentNote } : {}),
              ...(iterationNote ? { iterationNote } : {}),
            },
          });
        } else {
          chat.addToolResult({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            output:
              (isTabLaunch
                ? `Could not open a tab to read the page: ${outcome.reason ?? "unknown error"}.`
                : `Could not read the page: ${outcome.reason ?? "unknown error"}.${escalationNote ? ` ${escalationNote}` : ""}`) +
              // A failed read during an iteration is still an attempted item —
              // record it, don't silently skip (keeps the ledger complete).
              // A failed RESEARCH read is not an item (P6): say what it is
              // and what to do instead.
              (iteration
                ? isItemRead
                  ? " This is an attempted iteration item — call record_item_result with status=unreadable (or blocked) for it before moving to the next tab."
                  : " This URL is NOT one of the run's items — do not record it as one. If it was research (an employer page, a guide), record what is missing as a gap on the current item and continue; search_web (when available) can find official sources when a page is blocked."
                : ""),
          });
        }
      } catch (err) {
        chat.addToolResult({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          state: "output-error",
          errorText: err instanceof Error ? err.message : "browser read failed",
        });
      }
    },
    onError: (err) => {
      // An inapplicable replay is not a chat failure. A resumed stream whose
      // chunks reference a tool call this transcript never saw (continuation
      // buffers are not self-describing) throws mid-apply, having already
      // pushed a partial message. Restore the pre-resume transcript and stay
      // quiet: the durable history is the truth, and the run is still
      // completing server-side. Runs before the surface's own onError because
      // this is a state invariant, not a presentation choice.
      if (
        streamStartedViaResumeRef.current &&
        UIMessageStreamError.isInstance(err)
      ) {
        // Never restore an EMPTY baseline over a populated transcript — that
        // would turn a recoverable glitch into data loss on screen. An empty
        // capture means the resume beat hydration, which the gate now
        // prevents; the guard keeps that assumption from being load-bearing.
        const baseline = resumeBaselineRef.current;
        const restore = baseline != null && baseline.length > 0;
        if (restore) chat.setMessages(baseline);
        resumeBaselineRef.current = null;
        streamStartedViaResumeRef.current = false;
        // The SDK sets `status: "error"` immediately AFTER this callback
        // returns, so clearing inline would be overwritten and the surface
        // would still paint its error banner. A microtask lands after that
        // synchronous write; clearError() also restores status to "ready".
        queueMicrotask(() => chat.clearError());
        clientLogger.warn({
          layer: "ui",
          event: "resumable:replay_not_applicable",
          summary:
            "discarded a resumed stream whose chunks did not match this transcript",
          attrs: {
            conversation_id: conversationIdRef.current ?? undefined,
            chunk_type: err.chunkType,
            chunk_id: err.chunkId,
            restored: restore,
          },
        });
        return;
      }
      if (onError) {
        onError(err);
        return;
      }
      // Network resilience: a transient drop on a resumable, conversation-bound
      // chat is recoverable — reconnect to the server's buffered stream instead
      // of failing. Non-transient errors (auth, provider, server) and
      // unbound/transient chats surface immediately, as before.
      if (
        isTransientNetworkError(err) &&
        resumableEnabledRef.current &&
        conversationIdRef.current &&
        !reconnectingRef.current
      ) {
        reconnectingRef.current = true;
        void runReconnectLoop().finally(() => {
          reconnectingRef.current = false;
        });
        return;
      }
      // Don't stomp an in-flight reconnect's own toast with a duplicate.
      if (!reconnectingRef.current) {
        // Same words as the in-chat banner (ChatErrorBanner): a recognised
        // provider error reads as a sentence, anything else as before.
        toast.error(err.message ? describeChatError(parseChatError(err.message)) : "Chat request failed");
      }
    },
    onFinish: (event) => {
      const e = event as {
        message?: UIMessage;
        messages?: UIMessage[];
        finishReason?: string;
        isAbort?: boolean;
      };
      // Agentic Browsing Phase 1 — close the client-side research budget when its
      // findings are recorded (precise signal: a record_research_findings result
      // in the finished message). The next-user-turn backstop in handleSend
      // covers a run the model never closed. onToolCall owns opening + counting;
      // this only clears — so it can never mid-run reset the page count.
      const closedResearchRun = (e.message?.parts ?? []).some((part) => {
        const p = part as { type?: string; state?: string };
        return (
          p.type === "tool-record_research_findings" &&
          p.state === "output-available"
        );
      });
      if (closedResearchRun) researchRunRef.current = null;
      const isAbort = e.isAbort === true;
      const streamedMessages = e.messages ?? [];
      const finalMessages = isAbort
        ? stopPendingToolCalls(streamedMessages)
        : streamedMessages;
      const finalMessage =
        e.message && isAbort
          ? finalMessages.find((message) => message.id === e.message?.id) ??
            e.message
          : e.message;

      // AI SDK preserves partial tool input when a request is aborted. Replace
      // those live parts with terminal errors so tool cards and the thinking
      // indicator stop immediately instead of looking active indefinitely.
      if (isAbort) {
        setMessages(finalMessages);
      }

      // Forward to the consumer's onFinish (persistence, etc.) first.
      if (onFinish) {
        onFinish({
          messages: finalMessages,
          message: finalMessage,
          finishReason: e.finishReason,
          isAbort,
        });
      }

      // Surface AI note writes to any open MainPanelContent so the
      // chat's notes panel (or any other editor pointed at the same
      // contentId) reloads without a manual refresh. This MUST live
      // here (one-shot per real completion) instead of in ChatMessage
      // — putting it in the render path re-fires the dispatch every
      // time historical messages mount, which previously caused a
      // refetch loop on page open.
      try {
        const fresh = finalMessage;
        if (fresh && typeof window !== "undefined") {
          // Backstop only (v3.1 R2): the stream-time effect below has
          // usually dispatched these already as outputs arrived; the
          // shared seen-set makes this pass a no-op for anything it saw.
          for (const part of fresh.parts ?? []) {
            maybeDispatchArtifactRefresh(part, dispatchedArtifactToolCalls);
          }
        }
      } catch {
        /* never let dispatch errors break the chat */
      }

      // An aborted partial answer is not a completed state worth suggesting
      // next actions from. It also keeps the UI quiet after Stop.
      if (isAbort) {
        clearFollowUps();
        return;
      }

      // Fire suggested follow-ups (Session 7). Decorative, soft-fails
      // to an empty list — never blocks the chat UX.
      try {
        const settings = useSettingsStore.getState().ai;
        if (settings?.showFollowUps === false) return;
        void fetchFollowUps(finalMessages);
      } catch {
        // Settings store unavailable — skip silently.
      }
    },
  });

  const {
    messages,
    sendMessage,
    status,
    stop: stopRequest,
    error,
    setMessages,
    regenerate,
    addToolApprovalResponse,
    resumeStream,
  } = chat;

  // ── cache volley (ITERATION-RUN-HARNESS-FIXES §10 round 3) ──
  // A turn stopped on a pending approval keeps its prompt in the provider's
  // cache only for the cache's lifetime (Anthropic 5 min, older OpenAI 5–10).
  // ONE volley shortly before that lapses re-reads the cached prefix, which
  // refreshes it, so an approval answered within ~10 minutes still resumes
  // warm. Providers whose cache outlives the window (GPT-5.6+, 30 min) and
  // providers with no controllable cache get none (`cacheVolleyDelayMs`).
  // Cancelled when the approval is answered, the chat changes, or the
  // surface unmounts; never repeated for the same pending approvals.
  const volleyedApprovalsRef = useRef<Set<string>>(new Set());
  // When each pending approval was first seen — the delay is measured from
  // there, so an unrelated re-render cannot restart the clock past expiry.
  const pendingSinceRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (status !== "ready") return;
    const key = pendingApprovalKey(messages);
    if (!key || volleyedApprovalsRef.current.has(key)) return;
    const last = messages[messages.length - 1];
    const route = (last?.metadata as { modelRoute?: { providerId?: string; modelId?: string } } | undefined)
      ?.modelRoute;
    const delay = cacheVolleyDelayMs(route?.providerId ?? providerId, route?.modelId ?? modelId);
    if (delay === null) return;
    const baseline = lastSentBodies.get(conversationKey);
    if (!baseline) return;
    const now = Date.now();
    const since = pendingSinceRef.current.get(key) ?? now;
    pendingSinceRef.current.set(key, since);
    const timer = setTimeout(() => {
      volleyedApprovalsRef.current.add(key);
      void fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...baseline,
          id: conversationKey,
          messages: compactToolOutputs(messages),
          trigger: "submit-message",
          warmOnly: true,
        }),
      }).catch(() => null);
    }, Math.max(0, delay - (now - since)));
    return () => clearTimeout(timer);
  }, [status, messages, providerId, modelId, conversationKey]);

  // ── active playbook: derived phase index (AI v3.2 T3) ──
  // Phase index is DERIVED from the message history, not manually
  // incremented — the count of phase_checkpoint tool calls that have
  // resolved so far this conversation, mirroring ChatViewer's phaseTokens
  // bucketing. That keeps it correct across reloads/regenerate with no
  // separate state to desync.
  const resolvedPhaseIndex = useMemo(() => {
    let count = 0;
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      for (const part of m.parts ?? []) {
        const p = part as { type?: string; state?: string; output?: unknown };
        if (p.type !== "tool-phase_checkpoint") continue;
        // Count only APPROVED checkpoints. phase_checkpoint's execute() runs
        // ONLY on approval and returns an object carrying `__checkpoint`.
        // Revise and Approve-with-tweaks are BOTH `approved: false` (see
        // PhaseCheckpointCard) — their execute never runs, the phase is redone
        // and re-checkpointed. Counting every resolved part would advance the
        // index twice for one revised phase and inject the wrong phase. Gate
        // on the executed output shape so only genuine completions advance.
        const out = p.output;
        const executed =
          (typeof out === "object" &&
            out !== null &&
            (out as { __checkpoint?: unknown }).__checkpoint === true) ||
          (typeof out === "string" && out.includes('"__checkpoint"'));
        if (p.state === "output-available" && executed) count++;
      }
    }
    return count;
  }, [messages]);

  const activeCharter = useMemo<ActiveCharter | null>(() => {
    if (!effectiveCharterId) return null;
    const phaseCount =
      charters.find((p) => p.id === effectiveCharterId)?.phaseCount ?? 0;
    return {
      id: effectiveCharterId,
      title: effectiveCharterTitle ?? "",
      phaseIndex: resolvedPhaseIndex,
      phaseCount,
    };
  }, [effectiveCharterId, effectiveCharterTitle, charters, resolvedPhaseIndex]);

  // The quest this thread writes into. Recomputed from messages so it survives
  // the request boundaries a run spans, and so reopening the conversation
  // restores the pin from the transcript rather than from lost state.
  const activeQuest = useMemo<ActiveQuest | null>(
    () => deriveActiveQuest(messages),
    [messages],
  );

  // Stream-time freshness (v3.1 R2): dispatch artifact refresh as tool
  // outputs ARRIVE in the stream, not just at turn end — a playbook turn
  // can run for minutes, and the file tree stayed stale the whole time.
  // The onFinish pass above remains as the backstop; the shared seen-set
  // keeps the two from double-firing.
  useEffect(() => {
    // Active turns only — on conversation load (status "ready") historical
    // outputs must NOT dispatch, or every page open triggers a spurious
    // refetch (the original render-path-dispatch hazard). Turn-end outputs
    // are the onFinish backstop's job.
    if (status !== "streaming" && status !== "submitted") return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    for (const part of last.parts ?? []) {
      maybeDispatchArtifactRefresh(part, dispatchedArtifactToolCalls);
    }
  }, [messages, status]);

  // Keep the transport's baseline body for this chat current. Internal
  // SDK sends (approval resume, regenerate) read it at request time.
  useEffect(() => {
    chatBodyResolvers.set(conversationKey, () => ({
      contentId,
      conversationId,
      contextId: activeContextId ?? null,
      providerId,
      modelId,
      mentionedContentIds: [] as string[],
      // Side-panel page context (B2). Null everywhere but the browser panel,
      // where the shell attaches what the extension captured. Read at send
      // time so the freshest capture rides the turn.
      pageContext: getAttachedPageContext(),
      // Lightweight current-page hint (url+title) so the model knows what page the
      // user is viewing even without the attach toggle — for "summarize this page".
      currentPage: getCurrentPageHint(),
      // The garden doc the user is actively viewing (focused tab) — lets the chat
      // resolve "this note/doc" without the user naming it (internal twin of
      // currentPage). Null in the embed panel and when nothing readable is focused.
      viewedContent: getActiveViewedContentHint(),
      viewedReader: activeExtensionAiContext(),
      activeWorkspaceId: getActiveWorkspaceIdHint(),
      // Attached playbook (AI v3.2 T3) — read at request time so approval
      // resumes / internal sends carry the same binding as the turn that
      // started them.
      charterId: effectiveCharterId,
      charterDetached,
      activePhaseIndex: resolvedPhaseIndex,
      // Output-target chip (WS7): where new content lands by default.
      outputTarget,
      // Model pin (AI 3.4): true ⇒ the user's pick is the ladder's top rung
      // and playbook phase directives are ignored for this conversation.
      modelPinned,
      searchBackend,
      // Agentic Browsing Phase 0: is the browser extension reachable right now?
      // Gates the client-executed read_page_in_browser tool. Read at send time.
      browserExtensionAvailable: isExtensionAcquireAvailable(),
      // Slice 5c: co-browse is trust-gated to the side panel — true only there.
      coBrowseAvailable: isCoBrowseAvailable(),
      // OCR-PASTE-PLAN D8: this browser can run local OCR → read_image_text.
      localOcrAvailable: isLocalOcrSupported(),
      // AI-VIEW-SCREEN-PLAN D1: the app can screenshot itself → view_screen
      // (the panel's equivalent rides on coBrowseAvailable).
      appCaptureAvailable: isAppCaptureSupported(),
      // Scribe (SCRIBE-PLAN P1/P9) — same every-body-site requirement.
      ...(scribe
        ? {
            scribe: true,
            launchedFrom: launchedFrom ?? null,
            ...(scribeConnectionId ? { connectionId: scribeConnectionId } : {}),
            ...(scribeRung ? { scribeRung } : {}),
          }
        : {}),
    }));
    return () => {
      chatBodyResolvers.delete(conversationKey);
      lastSentBodies.delete(conversationKey);
    };
  }, [
    conversationKey,
    contentId,
    conversationId,
    activeContextId,
    providerId,
    modelId,
    effectiveCharterId,
    charterDetached,
    resolvedPhaseIndex,
    outputTarget,
    modelPinned,
    searchBackend,
    scribe,
    launchedFrom,
    scribeConnectionId,
    scribeRung,
  ]);

  // ── resumable streams (AI 3.3) ──
  // Re-attach to an in-flight server stream after a reload or in a
  // second tab. One attempt per conversationKey: fired the first time
  // this chat is bound + idle, then never again for the same instance.
  //
  // Deliberately NOT useChat's `resume: true` option: resumeStream()
  // replaces the transport's active response unconditionally, and
  // conversationId can bind mid-turn (fresh chat promoted after its
  // first send) — the option's mount-effect would then fire while a
  // stream is rendering and clobber it. Gating on idle status closes
  // that window; the server's 204 makes the no-stream case free.
  const resumableStreamsEnabled = useSettingsStore(
    (s) => s.ai?.resumableStreams !== false,
  );
  const resumeAttemptedForKeyRef = useRef<string | null>(null);
  // `streamStartedViaResumeRef` + `resumeBaselineRef` are declared above, with
  // the other refs the useChat onError closure reads.
  //
  // Keep the network-resilience refs current for the onError closure + the
  // reconnect loop, which read them off-render. A no-dep effect (pure ref
  // writes) is the compiler-safe way to mirror live values into refs. This
  // MUST stay declared above the resume effect below: effects run in
  // declaration order, and hydration commits `setMessages(history)` in the
  // same batch that flips `historyReady`, so the resume would otherwise
  // capture last render's (empty) transcript as its restore point.
  useEffect(() => {
    streamStatusRef.current = status;
    resumeStreamRef.current = resumeStream;
    resumableEnabledRef.current = resumableStreamsEnabled;
    conversationIdRef.current = conversationId ?? null;
    messagesRef.current = messages;
  });

  useEffect(() => {
    if (!resumableStreamsEnabled || !conversationId) return;
    // WAIT for persisted history rather than skipping the resume: the replay
    // buffer is only self-describing for the FIRST request of a turn, so a
    // continuation must land on a transcript that already holds the pending
    // tool call. Flipping true re-runs this effect, which is the resume.
    if (!historyReady) return;
    if (status === "streaming" || status === "submitted") return;
    // Another view in this tab is already on that stream; attaching a second
    // reader would persist the reply twice (conversation-mirror.ts).
    if (hasLiveTurn(conversationId)) return;
    if (resumeAttemptedForKeyRef.current === conversationKey) return;
    resumeAttemptedForKeyRef.current = conversationKey;
    streamStartedViaResumeRef.current = true;
    resumeBaselineRef.current = messagesRef.current;
    void resumeStream();
  }, [
    resumableStreamsEnabled,
    conversationId,
    conversationKey,
    historyReady,
    status,
    resumeStream,
  ]);

  const isActive = status === "streaming" || status === "submitted";
  const stop = useCallback(() => {
    // Settle synchronously for immediate visual feedback; the SDK's abort
    // onFinish path repeats the normalization on its authoritative snapshot
    // before persistence.
    stopRequest();
    setMessages((current) => stopPendingToolCalls(current));
    clearFollowUps();
    // Stop means STOP — including the browser (owner report 2026-09-18).
    // Until now the debugger attachment outlived the conversation that opened
    // it: only the indicator's own Stop bar ever detached, so a stopped run
    // left the tab attached, Chrome still telling the user it was being
    // debugged, and every later co-browse on that tab refused with "another
    // debugger is already attached".
    //
    // Deliberately NOT done at turn end: a charter run spans several turns on
    // one tab, and tearing down between them would re-open constantly and
    // discard the user's page state — the thing BIND-FIRST exists to protect.
    if (isCoBrowseActive()) {
      markCoBrowseInactive(); // optimistic: drop the bar now
      void coBrowseDetach().catch(() => {
        // Best-effort: the tab may already be gone. The extension's own
        // reclaim-on-attach covers whatever this misses.
      });
    }
  }, [stopRequest, setMessages, clearFollowUps]);

  // ── per-message provider + model stamping ──
  // AI SDK's UIMessage doesn't carry provider/model identity — we
  // attach our own map keyed by message id. When the user sends a turn
  // we capture the active provider AND model, then stamp both the
  // user's message and the assistant response that follows. This keeps
  // a message's visual identity (and metadata) stable even if the user
  // later switches providers mid-conversation.
  const [messageStamps, setMessageStamps] = useState<
    Record<string, MessageStamp>
  >({});

  /** Captured at handleSend; consumed by the messages-watcher effect. */
  const pendingStampRef = useRef<MessageStamp | null>(null);

  // Functional setState lets us drop `messageStamps` from the deps
  // array — the effect only re-runs when `messages` changes, and the
  // setter bails out (returns prev) when there's nothing new to stamp,
  // avoiding the React Compiler's "setState in effect cascades" rule.
  useEffect(() => {
    const pending = pendingStampRef.current;
    if (!pending) return;

    setMessageStamps((prev) => {
      let next: Record<string, MessageStamp> | null = null;
      for (const m of messages) {
        if (m.role !== "user" && m.role !== "assistant") continue;
        if (prev[m.id]) continue;
        if (!next) next = { ...prev };
        next[m.id] = pending;
      }
      return next ?? prev;
    });
  }, [messages]);

  const getMessageStamp = useCallback(
    (messageId: string, fallback: MessageStamp): MessageStamp => {
      return messageStamps[messageId] ?? fallback;
    },
    [messageStamps],
  );

  /** Back-compat shim — returns just the providerId. */
  const getProviderForMessage = useCallback(
    (messageId: string, fallback: string): string => {
      return messageStamps[messageId]?.providerId ?? fallback;
    },
    [messageStamps],
  );

  const seedMessageStamps = useCallback(
    (stamps: Record<string, MessageStamp>) => {
      setMessageStamps((prev) => {
        let next: Record<string, MessageStamp> | null = null;
        for (const [id, stamp] of Object.entries(stamps)) {
          if (prev[id]) continue; // never clobber a this-session stamp
          if (!next) next = { ...prev };
          next[id] = stamp;
        }
        return next ?? prev;
      });
    },
    [],
  );

  // No separate mention tracking — the composer's `value` is the
  // canonical `@[Title](id)` form, so handleSend extracts IDs directly.

  // ── attachments (Session 5b) ──
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);

  // Does the active model accept image inputs? Drives the composer's image
  // affordance and whether attached images are read as text (D18). The same
  // test the server applies: the catalog row PLUS id inference and the bare
  // id of a namespaced model — a gateway's `anthropic/claude-…` or a
  // hand-added model used to count as text-only here and had images refused.
  const supportsImageAttachments = useMemo(() => {
    const provider = PROVIDER_CATALOG.find((p) => p.id === providerId);
    const model = provider?.models.find((m) => m.id === modelId);
    return effectiveCapabilities({ id: modelId, capabilities: model?.capabilities }).has("vision");
  }, [providerId, modelId]);

  // An image is not sendable to a model that can't see until its text has
  // been read (or reading failed) — Send waits as it does for an upload.
  const attachmentsUploading = attachments.some(
    (a) =>
      a.status === "uploading" ||
      (!supportsImageAttachments && a.kind === "image" && a.status === "ready" && a.ocrStatus !== "done" && a.ocrStatus !== "failed"),
  );

  // D18: a model that can't see gets an image's TEXT. Read on this device as
  // soon as the image is attached — or the moment a text-only model is picked
  // — so Send never waits on a cold OCR engine. Started once per attachment.
  const ocrStartedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (supportsImageAttachments) return;
    for (const a of attachments) {
      if (a.kind !== "image" || a.status !== "ready" || a.ocrStatus || ocrStartedRef.current.has(a.id)) continue;
      ocrStartedRef.current.add(a.id);
      const { id, localFile, contentNodeId } = a;
      void (async () => {
        setAttachments((prev) => prev.map((x) => (x.id === id ? { ...x, ocrStatus: "reading" } : x)));
        try {
          let source = localFile;
          if (!source && contentNodeId) {
            const res = await fetch(`/api/content/content/${encodeURIComponent(contentNodeId)}/download?stream=true`, {
              credentials: "include",
            });
            if (!res.ok) throw new Error(`could not load the image (HTTP ${res.status})`);
            source = await res.blob();
          }
          if (!source) throw new Error("the image is not available on this device");
          const read = await recognizeImageText(source);
          setAttachments((prev) =>
            prev.map((x) => (x.id === id ? { ...x, ocrStatus: "done", ocrText: read.text, ocrExtraction: read.extraction } : x)),
          );
        } catch (error) {
          setAttachments((prev) =>
            prev.map((x) =>
              x.id === id
                ? { ...x, ocrStatus: "failed", error: error instanceof Error ? error.message : "text could not be read" }
                : x,
            ),
          );
        }
      })();
    }
  }, [attachments, supportsImageAttachments]);

  // Does the active model accept audio inputs (audio-input capability)? Uses
  // effectiveCapabilities so id-inferred audio models (Gemini, gpt-4o-audio)
  // count even when the catalog row doesn't declare the flag.
  const supportsAudioAttachments = useMemo(() => {
    const provider = PROVIDER_CATALOG.find((p) => p.id === providerId);
    const model = provider?.models.find((m) => m.id === modelId);
    return effectiveCapabilities({
      id: modelId,
      capabilities: model?.capabilities,
    }).has("audio-input");
  }, [providerId, modelId]);

  const addAttachmentFiles = useCallback((files: File[] | FileList) => {
    const list = Array.from(files);
    for (const file of list) {
      const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const initialKind: ChatAttachment["kind"] = file.type.startsWith("image/")
        ? "image"
        : file.type.startsWith("audio/")
          ? "audio"
          : file.type === "application/pdf" ||
              file.name.toLowerCase().endsWith(".pdf")
            ? "document"
            : "text";
      setAttachments((prev) => [
        ...prev,
        { id, name: file.name, kind: initialKind, status: "uploading" },
      ]);
      void (async () => {
        try {
          // Convert Apple HEIC/HEIF to JPEG in the browser before upload so
          // it renders cross-browser and vision models can read it.
          const uploadFile = await convertHeicToJpegFile(file);
          const form = new FormData();
          form.append("file", uploadFile);
          const res = await fetch("/api/ai/attachments/upload", {
            method: "POST",
            credentials: "include",
            body: form,
          });
          const body = await res.json();
          if (!res.ok) throw new Error(body?.error || "Upload failed");
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === id
                ? {
                    ...a,
                    status: "ready",
                    kind: body.kind,
                    url: body.url,
                    storageKey: body.key,
                    contentNodeId: body.contentNodeId,
                    mediaType: body.mediaType,
                    text: body.text,
                    // D18: kept for on-device OCR when the model can't see.
                    ...(body.kind === "image" ? { localFile: uploadFile } : {}),
                  }
                : a,
            ),
          );
        } catch (e) {
          const message = e instanceof Error ? e.message : "Upload failed";
          setAttachments((prev) =>
            prev.map((a) =>
              a.id === id ? { ...a, status: "error", error: message } : a,
            ),
          );
          toast.error(message);
        }
      })();
    }
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  // ── Folder Studio tool invocation ──
  // A studio tool tile stashes its composed prompt in sessionStorage before
  // switching the sidebar to the chat tab; the engine consumes it exactly
  // once as soon as it can send. Storage (not a CustomEvent) makes the
  // hand-off survive the tab-mount race; removeItem-before-send makes it
  // single-shot even under StrictMode double-effects.
  //
  // It also waits to be BOUND to a saved conversation with its transcript
  // loaded. An unbound send is a scratch chat: the server only persists a turn
  // that carries a conversationId, so the run vanished the moment the user left
  // the chat rail (and never appeared in the tab list). The sidebar's activeId
  // is null for its first render, so this effect used to win that race even
  // when the folder already had chats. Waiting for history matters too: the
  // loader's setMessages() would wipe a turn that started before it landed.
  // The stash stays in storage until then; StudioTab makes sure a conversation
  // exists to bind to.
  useEffect(() => {
    if (!contentId || !conversationId || !historyReady || status !== "ready") {
      return;
    }
    let prompt: string | null = null;
    try {
      const key = `dg:studio-invoke:${contentId}`;
      prompt = window.sessionStorage.getItem(key);
      if (prompt) window.sessionStorage.removeItem(key);
    } catch {
      return; // storage unavailable — tile falls back to nothing sent
    }
    if (!prompt || !prompt.trim()) return;
    sendMessage(
      {
        parts: [
          createOutputTargetMessagePart(outputTarget),
          { type: "text", text: prompt },
        ],
      },
      {
        body: {
          contentId,
          conversationId,
          contextId: activeContextId ?? null,
          providerId,
          modelId,
          mentionedContentIds: [],
          outputTarget,
          // Model pin (AI 3.4) — see handleSend for why every per-call
          // body must carry it.
          modelPinned,
          searchBackend,
        },
      },
    );
  }, [
    contentId,
    status,
    historyReady,
    sendMessage,
    conversationId,
    activeContextId,
    providerId,
    modelId,
    outputTarget,
    modelPinned,
    searchBackend,
  ]);

  // ── send ──
  // `input` is already canonical `@[Title](id)` (the composer's
  // contenteditable serializer emits that form). Dynamic request data
  // (contentId / provider / model / mentions) flows per-call via the
  // second arg's body — no transport-level refs needed.
  const handleSend = useCallback(() => {
    // A fresh user send has no buffered backlog — clear the resume flag so
    // this turn types normally (and un-stick the no-stream 204 case).
    streamStartedViaResumeRef.current = false;
    // Supersede any in-flight reconnect loop: this new stream's "submitted"
    // status must not be mistaken for a recovery of the dropped one.
    reconnectGenRef.current += 1;
    if (reconnectToastIdRef.current != null) {
      toast.dismiss(reconnectToastIdRef.current);
      reconnectToastIdRef.current = null;
    }
    // Agentic Browsing Phase 1 — a fresh user turn ends any prior research run
    // (backstop for a run the model never closed via record_research_findings),
    // so this turn's reads are never charged to a stale budget.
    researchRunRef.current = null;
    const text = input.trim();
    const ready = attachments.filter((a) => a.status === "ready" && a.url);
    const hasAudioParts = ready.some((a) => a.kind === "audio");

    // Nothing to send (no text, no ready attachments).
    if (!text && ready.length === 0) return;
    // Don't send while uploads are still in flight.
    if (attachmentsUploading) return;

    // Drop any follow-up chips from the previous turn — they describe
    // a state that's about to change.
    clearFollowUps();

    // No vision guard (D18): a model that can't see gets each image's text,
    // read on this device (the OCR effect; Send waits for it through
    // attachmentsUploading). The chat route inlines it.

    // Audio guard: only audio-input-capable models can hear a clip. Without
    // this the model silently gets a placeholder and ignores the audio.
    if (hasAudioParts && !supportsAudioAttachments) {
      toast.error(
        "The selected model can't process audio. Switch to an audio-input model (e.g. Gemini) or remove the audio.",
      );
      return;
    }

    // value is already canonical `@[Title](id)` — extract IDs for the
    // chat route's mentionedContentIds. Dedupe to avoid double-fetching.
    const ids: string[] = [];
    const seen = new Set<string>();
    const re = new RegExp(MENTION_RE.source, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const id = m[2];
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }

    // Build the user message parts explicitly so attachments are
    // first-class, persisted file parts (a chip that survives reload) —
    // NOT folded into the visible text. For non-image attachments we stash
    // the extracted text in `providerMetadata.app.text`; the chat route
    // reads it to inline content for providers that can't consume the file
    // natively, while the displayed/persisted message stays a clean chip.
    const parts: UIMessage["parts"] = [
      createOutputTargetMessagePart(outputTarget),
    ];
    if (effectiveCharterId) {
      // Unlike the composer-only chip, this data part belongs to the sent
      // user turn, survives persistence/reload, and renders alongside that
      // message. The server validates the id independently before adding
      // authoritative model context.
      parts.push(
        createCharterMessageAttachmentPart({
          id: effectiveCharterId,
          title: effectiveCharterTitle ?? "Attached charter",
          phaseIndex: resolvedPhaseIndex,
          phaseCount: activeCharter?.phaseCount ?? 0,
        }),
      );
    }
    // Durable trace (plan D13): snapshot each mentioned folder's gate chip
    // into a persisted data part rendered with the sent message. The server
    // re-gates at send regardless (authoritative half of sweep B5).
    for (const id of ids) {
      const gate = folderGates[id];
      if (gate) parts.push(createFolderContextMentionPart(gate));
    }
    if (text) parts.push({ type: "text", text });
    for (const a of ready) {
      const part: FileUIPart = {
        type: "file",
        url: a.url!,
        mediaType: a.mediaType ?? "application/octet-stream",
        filename: a.name,
      };
      // `app` metadata rides with the persisted part (stripped before it
      // reaches the provider): `text` for server-side inlining of
      // non-native files, `key` so trash purge can delete the blob.
      const app: Record<string, string> = {};
      if (a.kind !== "image" && a.text) app.text = a.text;
      // D18: the image's text for a model that can't see it. A vision model
      // still gets the image itself — the route decides by the executed model.
      if (a.kind === "image" && a.ocrStatus === "done" && a.ocrExtraction) {
        app.ocrText = a.ocrText ?? "";
        app.ocrExtraction = JSON.stringify(a.ocrExtraction);
      }
      if (a.storageKey) app.key = a.storageKey;
      if (a.contentNodeId) app.contentNodeId = a.contentNodeId;
      if (Object.keys(app).length > 0) part.providerMetadata = { app };
      parts.push(part);
    }

    // Capture the active provider + model for this turn — the watcher
    // effect stamps both the new user message and the assistant response.
    pendingStampRef.current = { providerId, modelId };

    // Hand the exact sent parts to the binding hook so attachments
    // persist even if AI SDK normalizes file parts out of the in-memory
    // message afterwards.
    if (pendingUserPartsRef) pendingUserPartsRef.current = parts;

    setInput("");
    setAttachments([]);
    // Composer chips hand off to the durable message parts above.
    setFolderGates({});
    // Sending implies the user wants to watch the reply — re-engage
    // auto-scroll even if they'd scrolled up reading earlier turns.
    pinnedRef.current = true;
    setShowJumpToLatest(false);
    sendMessage(
      { parts },
      {
        body: {
          contentId,
          conversationId,
          contextId: activeContextId ?? null,
          providerId,
          modelId,
          mentionedContentIds: ids,
          // Attached side-panel page context (B2). Null outside the panel.
          // Lives on the explicit send body because that becomes the
          // snapshotted per-call body — the resolver is only a fallback.
          pageContext: getAttachedPageContext(),
          currentPage: getCurrentPageHint(),
          // The garden doc the user is actively viewing (focused tab) — lets the
          // chat resolve "this note/doc" without the user naming it (internal twin
          // of currentPage). Null in the embed panel / when nothing readable.
          viewedContent: getActiveViewedContentHint(),
          viewedReader: activeExtensionAiContext(),
          activeWorkspaceId: getActiveWorkspaceIdHint(),
          // Attached playbook (AI v3.2 T3).
          charterId: effectiveCharterId,
          charterDetached,
          activePhaseIndex: resolvedPhaseIndex,
          // Output-target chip (WS7).
          outputTarget,
          // Model pin (AI 3.4). MUST live on every per-call body: the
          // transport snapshots this body into lastSentBodies BEFORE the
          // resolver baseline is consulted, so a flag that lives only in
          // the resolver never reaches the server after a real send.
          modelPinned,
          searchBackend,
          // Agentic Browsing Phase 0 — same per-call-body requirement as above.
          browserExtensionAvailable: isExtensionAcquireAvailable(),
          // Slice 5c co-browse gate — same per-call-body requirement.
          coBrowseAvailable: isCoBrowseAvailable(),
          // read_image_text gate (OCR-PASTE-PLAN D8) — same requirement.
          localOcrAvailable: isLocalOcrSupported(),
          // view_screen gate (AI-VIEW-SCREEN-PLAN D1) — same requirement.
          appCaptureAvailable: isAppCaptureSupported(),
          // Scribe (SCRIBE-PLAN P1/P9) — same per-call-body requirement.
          ...(scribe
        ? {
            scribe: true,
            launchedFrom: launchedFrom ?? null,
            ...(scribeConnectionId ? { connectionId: scribeConnectionId } : {}),
            ...(scribeRung ? { scribeRung } : {}),
          }
        : {}),
        },
      },
    );
  }, [
    input,
    attachments,
    attachmentsUploading,
    folderGates,
    supportsAudioAttachments,
    pendingUserPartsRef,
    sendMessage,
    contentId,
    conversationId,
    activeContextId,
    providerId,
    modelId,
    effectiveCharterId,
    charterDetached,
    effectiveCharterTitle,
    activeCharter,
    resolvedPhaseIndex,
    outputTarget,
    modelPinned,
    searchBackend,
    clearFollowUps,
    scribe,
    launchedFrom,
    scribeConnectionId,
    scribeRung,
  ]);

  // ── edit / regenerate (Session 5a) ──
  // Shared request body for re-runs (provider/model routing + association).
  const reRunBody = useCallback(
    () => ({
      contentId,
      conversationId,
      providerId,
      modelId,
      mentionedContentIds: [] as string[],
      // Edited/regenerated turns keep the attached page context too (B2).
      pageContext: getAttachedPageContext(),
      currentPage: getCurrentPageHint(),
      // The garden doc the user is actively viewing (focused tab) — lets the chat
      // resolve "this note/doc" without the user naming it (internal twin of
      // currentPage). Null in the embed panel and when nothing readable is focused.
      viewedContent: getActiveViewedContentHint(),
      viewedReader: activeExtensionAiContext(),
      activeWorkspaceId: getActiveWorkspaceIdHint(),
      // Attached playbook (AI v3.2 T3) rides re-runs too, for continuity.
      charterId: effectiveCharterId,
      charterDetached,
      activePhaseIndex: resolvedPhaseIndex,
      // Output-target chip (WS7).
      outputTarget,
      // Model pin (AI 3.4) — see handleSend for why every per-call body
      // must carry it.
      modelPinned,
      searchBackend,
      // Scribe (SCRIBE-PLAN P1/P9) rides re-runs too.
      ...(scribe
        ? {
            scribe: true,
            launchedFrom: launchedFrom ?? null,
            ...(scribeConnectionId ? { connectionId: scribeConnectionId } : {}),
            ...(scribeRung ? { scribeRung } : {}),
          }
        : {}),
    }),
    [
      contentId,
      conversationId,
      providerId,
      modelId,
      effectiveCharterId,
      charterDetached,
      resolvedPhaseIndex,
      outputTarget,
      modelPinned,
      searchBackend,
      scribe,
      launchedFrom,
      scribeConnectionId,
      scribeRung,
    ],
  );

  const editMessage = useCallback(
    async (messageId: string, newText: string) => {
      const text = newText.trim();
      if (!text) return;
      const idx = messages.findIndex((m) => m.id === messageId);
      if (idx === -1) return;

      // Supersede the old turn (inclusive) + everything after, server-side.
      await truncateRef?.current?.(messageId, true);

      // Truncate the visible list to before the edited message, then send
      // the new text as a fresh turn. Stamp it with the active selection.
      pendingStampRef.current = { providerId, modelId };
      setMessages(messages.slice(0, idx));
      // { parts } shape (matches handleSend / studio-invoke).
      const editedParts: UIMessage["parts"] = [
        createOutputTargetMessagePart(outputTarget),
      ];
      if (effectiveCharterId) {
        editedParts.push(
          createCharterMessageAttachmentPart({
            id: effectiveCharterId,
            title: effectiveCharterTitle ?? "Attached charter",
            phaseIndex: resolvedPhaseIndex,
            phaseCount: activeCharter?.phaseCount ?? 0,
          }),
        );
      }
      editedParts.push({ type: "text", text });
      void sendMessage(
        { parts: editedParts },
        { body: reRunBody() }
      );
    },
    [
      messages,
      setMessages,
      sendMessage,
      reRunBody,
      providerId,
      modelId,
      truncateRef,
      effectiveCharterId,
      effectiveCharterTitle,
      activeCharter,
      resolvedPhaseIndex,
      outputTarget,
    ],
  );

  const regenerateMessage = useCallback(
    async (messageId: string) => {
      const target = messages.find((m) => m.id === messageId);
      if (!target || target.role !== "assistant") return;

      // A regenerated turn is freshly generated — no buffered backlog, so
      // it should type normally, not settle like a resume.
      streamStartedViaResumeRef.current = false;

      // Supersede the old answer (inclusive) + anything after, server-side.
      await truncateRef?.current?.(messageId, true);

      pendingStampRef.current = { providerId, modelId };
      void regenerate({ messageId, body: reRunBody() });
    },
    [messages, regenerate, reRunBody, providerId, modelId, truncateRef],
  );

  // ── cleanup mention timer ──
  useEffect(() => {
    return () => {
      if (mentionTimerRef.current) clearTimeout(mentionTimerRef.current);
    };
  }, []);

  // ── auto-scroll on new messages — only while pinned to the bottom ──
  useEffect(() => {
    if (!pinnedRef.current) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  return {
    messages,
    sendMessage,
    status,
    stop,
    error,
    setMessages,
    addToolApprovalResponse,
    isActive,
    // Only meaningful while a stream is active; the settle latch itself
    // lives per-message in the typewriter, so a stale-true ref between
    // turns is harmless, but gating on isActive keeps the contract clean.
    resumedStream: streamStartedViaResumeRef.current && isActive,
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
    handleModelChange,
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
    clearFollowUps,
    dismissFollowUps,
    scrollRef,
    setScrollEl,
    showJumpToLatest,
    scrollToBottom,
    getMessageStamp,
    getProviderForMessage,
    seedMessageStamps,
  };
}
