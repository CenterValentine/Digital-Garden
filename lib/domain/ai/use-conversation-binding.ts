/**
 * useConversationBinding — Session 4b (parity extraction).
 *
 * Encapsulates the "this surface is bound to a Conversation entity"
 * behavior so the sidebar `ChatPanel` and the full-page `ChatViewer`
 * share ONE implementation — guaranteeing they read and write the same
 * store. Before this hook the two surfaces persisted to different
 * backends (ConversationMessage vs ChatPayload), so renaming or adding a
 * turn in one left the other stale.
 *
 * Responsibilities:
 *   1. Initial load — fetch `/api/conversations/[id]`, hydrate messages,
 *      seed per-conversation provider memory, capture the title.
 *   2. Persist-on-finish — append unsaved turns to
 *      `/api/conversations/[id]/messages`. AI-SDK ids are tracked locally
 *      for dedup; the DB generates the row UUID (AI-SDK nanoids are NOT
 *      valid uuids, so we must never send them as the id).
 *   3. Auto-title — one idempotent attempt per mount after the first
 *      assistant turn lands.
 *
 * The caller owns the `useChat` engine and passes a `persistRef` (a ref
 * the engine's `onFinish` closes over) plus the engine's message state.
 * This hook populates `persistRef.current` with the persister.
 */

"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { clientLogger } from "@/lib/core/logger/client";
import { useAIChatStore } from "@/state/ai-chat-store";
import { useSettingsStore } from "@/state/settings-store";
import { normalizePersistedToolParts } from "@/lib/domain/ai/tool-state-persistence";
import { stripRevertSnapshotFromParts } from "@/lib/domain/ai/compact-tool-outputs";
import type { PersistMarks } from "@/lib/domain/ai/use-context-marks";
import { subscribeConversationEvents } from "@/state/conversation-cache-store";
import {
  createChatSurfaceId,
  liveTurnElsewhere,
  ownLiveTurn,
  publishLiveTurn,
  settleConversation,
  subscribeToMirror,
  viewCount,
} from "@/lib/domain/ai/conversation-mirror";
// Usage, segments AND cost all fold in one place — turn-diagnostics owns
// the per-request accumulator (it imports the client-safe pricing module
// by direct path, never the Prisma-bearing ai-connections barrel).
import {
  mergeTurnUsageMetadata,
  type TurnUsageAccum,
} from "@/lib/domain/ai/turn-diagnostics";

/** How long a finished turn may go unsaved before other views stop waiting. */
const MIRROR_SETTLE_BACKSTOP_MS = 8_000;
/** How often a closed view passes on the reply it is still receiving. */
const CLOSED_VIEW_PUBLISH_MS = 250;

/**
 * Optional payload that flows through `persistRef.current(...)` to
 * give persistTurns access to the SDK's onFinish snapshot — specifically
 * the fresh assistant message with its final `parts` and `metadata`.
 * React's useCallback closure for persistTurns can capture a stale
 * `messages` array when the SDK fires onFinish before React commits
 * its final tool/approval state; reading from this payload bypasses that race.
 */
export interface PersistFinishPayload {
  /** Fresh assistant UIMessage from the AI SDK's onFinish event. */
  freshAssistant?: {
    id: string;
    parts?: unknown[];
    metadata?: Record<string, unknown> | unknown;
  };
}

/**
 * Plaintext cache of a message's text parts, for FTS and quick summaries.
 * The server-persist path computes the same join; client-persisted rows
 * historically sent nothing, leaving textCache null forever.
 */
function computeTextCache(parts: unknown): string | null {
  if (!Array.isArray(parts)) return null;
  const text = parts
    .filter(
      (p): p is { type: string; text: string } =>
        !!p &&
        typeof p === "object" &&
        (p as { type?: unknown }).type === "text" &&
        typeof (p as { text?: unknown }).text === "string",
    )
    .map((p) => p.text)
    .join("\n");
  return text || null;
}

/**
 * Does this message carry anything worth a durable row? Any tool call, file,
 * reasoning or data part counts; text counts only when non-blank; `step-start`
 * is stream scaffolding and never counts on its own.
 *
 * Why this gate exists (2026-08-11): a stream that dies mid-apply leaves an
 * assistant message holding nothing but scaffolding. Persisting it appends a
 * permanently empty turn AFTER the real one — and because approval cards are
 * position-gated (`i === messages.length - 1` in the chat surfaces), that
 * silently expires every pending approval on the message above it. The user
 * sees "this action never ran" for an action that ran.
 */
function hasPersistableContent(parts: unknown): boolean {
  if (!Array.isArray(parts)) return false;
  return parts.some((part) => {
    const type = (part as { type?: unknown } | null)?.type;
    if (typeof type !== "string") return false;
    if (type === "step-start") return false;
    if (type === "text") {
      const text = (part as { text?: unknown }).text;
      return typeof text === "string" && text.trim().length > 0;
    }
    return true;
  });
}

interface MessageLike {
  id: string;
  role: string;
  parts: unknown;
}

interface UseConversationBindingParams {
  conversationId: string | null;
  /** Engine messages (AI SDK UIMessage[]). */
  messages: MessageLike[];
  /** Engine setMessages — typed loosely to avoid coupling to the SDK shape. */
  setMessages: (messages: unknown) => void;
  /** Resolve the persisted provider/model stamp for a message id. */
  getMessageStamp: (
    id: string,
    fallback: { providerId: string; modelId: string },
  ) => { providerId: string; modelId: string };
  /**
   * Seed per-message stamps from loaded history so the avatar tooltip
   * reflects the model that actually answered (not the active selection).
   */
  seedMessageStamps?: (
    stamps: Record<string, { providerId: string; modelId: string }>,
  ) => void;
  providerId: string;
  modelId: string;
  /**
   * Scribe (SCRIBE-PLAN P6): true when the surface's model is fixed by the
   * rung, not the shared session selection. Per-conversation provider
   * memory is then skipped on load — restoring a Scribe session's gateway
   * stamp into the ONE shared slot would hand it to every other open chat.
   */
  skipModelMemory?: boolean;
  /**
   * Where a loaded chat's model goes. Omitted: the shared session selection
   * (the sidebar and the full page). A chat block keeps its own model, so
   * opening a note never changes the sidebar's. Must be stable.
   */
  onRestoreModel?: (providerId: string, modelId: string) => void;
  /** The engine is sending or streaming — this surface owns the live turn. */
  isActive?: boolean;
  /** Stops the engine's stream, for a Stop pressed in another view. */
  stop?: () => void;
  /** Stable ref the engine's onFinish closes over; we populate `.current`. */
  persistRef: RefObject<(payload?: PersistFinishPayload) => void>;
  /**
   * Stable ref the engine's edit/regenerate handlers call to supersede
   * messages server-side (reconcile model). We populate `.current` with
   * a function that resolves the client id to its DB row and hides from
   * there onward. No-op in transient/unbound mode.
   */
  truncateRef?: RefObject<
    (clientId: string, inclusive: boolean) => Promise<void>
  >;
  /**
   * Stable ref the context-marks hook calls to persist a user mark
   * (CONTEXT-WINDOW-EDITOR-PLAN §4). Populated with a function that
   * resolves the client id to its DB row and PATCHes the merged marks.
   * Left null in transient/unbound mode (marks then ride in the message
   * metadata the first save carries).
   */
  marksRef?: RefObject<PersistMarks | null>;
  /**
   * Announces whether this hook's persisted transcript is in the chat yet.
   * `false` while a load is pending, `true` once messages are seeded (or the
   * load resolved to nothing). The engine's resumable-stream reattach waits on
   * it — see `historyReady` in useConversationEngine. Surfaces thread it
   * through a state hoisted ABOVE both hooks, since this one mounts second.
   */
  onHistoryReady?: (ready: boolean) => void;
  /**
   * Exact parts of the just-sent user turn (set by the engine). Used to
   * persist attachment file parts reliably, since AI SDK may drop them
   * from the in-memory message after the turn completes.
   */
  pendingUserPartsRef?: RefObject<unknown[] | null>;
  /** Notified after a successful auto-title so the caller can refresh UI. */
  onTitleChanged?: (conversationId: string) => void;
  /**
   * Single-fire flag for the transient-promote case (Stage 2). When the
   * caller just created the conversation locally (so we know the server
   * has zero messages for it) and the local in-memory chat is the
   * source of truth, set this ref to `true` before the conversationId
   * transitions from null → set. The load effect detects it on the
   * first run, SKIPS the fetch + setMessages call (which would wipe
   * the in-flight message), and resets the ref to false so subsequent
   * navigations load normally.
   *
   * Without this, the binding hook's initial-load effect fetches the
   * just-created conversation, gets `messages: []` from the server,
   * and calls setMessages([]) — wiping the user's first message
   * before it ever streams.
   */
  skipNextLoadRef?: RefObject<boolean>;
}

interface UseConversationBindingResult {
  /** True while the initial conversation load is in flight. */
  loadingInitial: boolean;
  /** When each loaded message was saved (ISO), for Scribe's margin. */
  savedTimes: Record<string, string>;
  /** The loaded conversation title (null until loaded / for transient). */
  conversationTitle: string | null;
  /**
   * The conversation's persisted custom-instruction context id at load
   * time (null until loaded / for transient). Consumers seed their local
   * picker selection from this.
   */
  initialActiveContextId: string | null;
  /** Target folder seed (AI v3 core S3) — {id, title} or null when untargeted. */
  initialTargetFolder: { id: string; title: string | null } | null;
  /** True when the seed came from the chat's location, not an explicit pick. */
  initialTargetInherited: boolean;
  /** The chat node's parent folder (location) — null when placeless. */
  initialTargetLocation: { id: string; title: string | null } | null;
  /**
   * True while another view in this tab is answering in this chat, until this
   * one has reloaded the saved result. Treat it as busy: don't send.
   */
  mirroring: boolean;
  /** Stop the other view's answer. */
  stopMirrored: () => void;
  /** The chat was deleted, or isn't this user's. */
  missing: boolean;
}

export function useConversationBinding({
  conversationId,
  messages,
  setMessages,
  getMessageStamp,
  seedMessageStamps,
  providerId,
  modelId,
  skipModelMemory = false,
  onRestoreModel,
  isActive = false,
  stop,
  persistRef,
  truncateRef,
  marksRef,
  pendingUserPartsRef,
  onTitleChanged,
  skipNextLoadRef,
  onHistoryReady,
}: UseConversationBindingParams): UseConversationBindingResult {
  // Ids already persisted to the DB — populated on load + each append.
  const savedIdsRef = useRef<Set<string>>(new Set());
  // client (AI-SDK) message id → DB row id. Loaded messages map to
  // themselves (their client id IS the DB uuid); session-created messages
  // get their mapping from the persist response. Used to resolve the
  // truncate anchor for edit/regenerate.
  const dbIdByClientIdRef = useRef<Map<string, string>>(new Map());
  // Parts signature per saved client id — detects continuations (approval
  // resumes mutate/extend an already-saved assistant message) so the
  // persister can PATCH the row instead of skipping it forever.
  const savedPartsSigRef = useRef<Map<string, string>>(new Map());
  // Per-turn usage totals across the turn's HTTP requests (client-executed
  // tools split one turn into several). Seeded from loaded history so
  // post-reload continuations add to persisted totals.
  const usageAccumRef = useRef<Map<string, TurnUsageAccum>>(new Map());
  const [loadingInitial, setLoadingInitial] = useState<boolean>(
    Boolean(conversationId),
  );
  // Held with its chat: a surface that switches chats must never report the
  // previous one's title for the new one.
  const [titleOf, setTitleOf] = useState<{ id: string; title: string | null } | null>(null);
  const conversationTitle =
    titleOf && titleOf.id === conversationId ? titleOf.title : null;
  const [savedTimes, setSavedTimes] = useState<Record<string, string>>({});
  const [initialActiveContextId, setInitialActiveContextId] = useState<
    string | null
  >(null);
  const [initialTargetFolder, setInitialTargetFolder] = useState<{
    id: string;
    title: string | null;
  } | null>(null);
  const [initialTargetInherited, setInitialTargetInherited] = useState(false);
  const [initialTargetLocation, setInitialTargetLocation] = useState<{
    id: string;
    title: string | null;
  } | null>(null);
  const triedAutoTitleRef = useRef<string | null>(null);
  const setSharedModel = useAIChatStore((s) => s.setActiveModelSelection);
  const restoreModel = onRestoreModel ?? setSharedModel;
  const [surfaceId] = useState(createChatSurfaceId);
  const [mirroring, setMirroring] = useState(false);
  const [missingId, setMissingId] = useState<string | null>(null);
  // Bumped when another view saved into this chat; re-runs the load below.
  const [reloadNonce, setReloadNonce] = useState(0);
  const loadedRef = useRef<{ id: string; nonce: number; done: boolean } | null>(null);
  // Live values for callbacks that outlive the render that made them.
  const isActiveRef = useRef(isActive);
  const stopRef = useRef(stop);
  const closedRef = useRef(false);
  useEffect(() => {
    isActiveRef.current = isActive;
    stopRef.current = stop;
  });

  // ─── Initial load ───
  useEffect(() => {
    // A reload of the chat already on screen: no loading state, and a model
    // picked here since the first load stays picked.
    const quiet =
      conversationId !== null &&
      loadedRef.current?.id === conversationId &&
      loadedRef.current.nonce !== reloadNonce;
    // A chat first seen mid-answer has shown messages but never loaded.
    const restoresModel = !quiet || !loadedRef.current?.done;
    const load = { id: conversationId ?? "", nonce: reloadNonce, done: false };
    loadedRef.current = conversationId ? load : null;
    if (!quiet) setMirroring(false);
    if (!conversationId) {
      savedIdsRef.current = new Set();
      dbIdByClientIdRef.current = new Map();
      savedPartsSigRef.current = new Map();
      usageAccumRef.current = new Map();
      setLoadingInitial(false);
      setTitleOf(null);
      setInitialActiveContextId(null);
      setInitialTargetFolder(null);
      setInitialTargetInherited(false);
      setInitialTargetLocation(null);
      // Nothing to load ⇒ nothing to wait for.
      onHistoryReady?.(true);
      return;
    }
    // Stage 2 — transient promote: when the caller just created this
    // conversation locally (so the server has no messages for it yet)
    // the in-memory chat is authoritative. Skipping the fetch avoids
    // a setMessages([]) call that would wipe the in-flight first
    // message. Consume the ref so the next conversationId change
    // loads normally.
    if (skipNextLoadRef?.current) {
      skipNextLoadRef.current = false;
      savedIdsRef.current = new Set();
      dbIdByClientIdRef.current = new Map();
      savedPartsSigRef.current = new Map();
      usageAccumRef.current = new Map();
      setLoadingInitial(false);
      // The in-memory chat IS the history on this path.
      onHistoryReady?.(true);
      return;
    }
    savedIdsRef.current = new Set();
    dbIdByClientIdRef.current = new Map();
    savedPartsSigRef.current = new Map();
    usageAccumRef.current = new Map();
    // Another view is answering in this chat right now: show that, and load
    // the saved transcript when it settles (the mirror subscription below).
    const live = liveTurnElsewhere(conversationId, surfaceId);
    if (live) {
      setMirroring(true);
      setLoadingInitial(false);
      onHistoryReady?.(false);
      seedMessageStamps?.(live.stamps);
      setMessages(live.messages);
      return;
    }
    if (!quiet) setLoadingInitial(true);
    // A pending load means the chat's transcript is not yet authoritative;
    // anything gated on it (stream resume) must hold until the finally below.
    onHistoryReady?.(false);
    let cancelled = false;
    (async () => {
      try {
        const url = `/api/conversations/${encodeURIComponent(conversationId)}`;
        let res: Response;
        try {
          res = await fetch(url, { credentials: "include" });
        } catch (err) {
          clientLogger.error({
            layer: "ui",
            event: "chat_load:network",
            summary: `network error loading conversation ${conversationId}`,
            attrs: { conversation_id: conversationId },
            error: err,
          });
          return;
        }
        if (!res.ok) {
          if (res.status === 404 && !cancelled) setMissingId(conversationId);
          clientLogger.warn({
            layer: "ui",
            event: "chat_load:non_ok",
            summary: `${res.status} loading conversation ${conversationId}`,
            attrs: { conversation_id: conversationId, status: res.status },
          });
          return;
        }
        let body: unknown;
        try {
          body = await res.json();
        } catch (err) {
          clientLogger.error({
            layer: "ui",
            event: "chat_load:json_parse",
            summary: "could not parse conversation response",
            attrs: { conversation_id: conversationId },
            error: err,
          });
          return;
        }
        if (cancelled) return;
        // A turn started elsewhere while this was loading; its transcript is
        // newer, and its settle reloads.
        if (liveTurnElsewhere(conversationId, surfaceId)) return;
        const data = (body as {
          data?: {
            messages?: unknown[];
            title?: string | null;
            activeContextId?: string | null;
            targetFolderId?: string | null;
            targetFolderTitle?: string | null;
            inferredTargetFolder?: { id: string; title: string | null } | null;
          };
        })?.data;
        const stored = data?.messages ?? [];
        load.done = true;
        setTitleOf({ id: conversationId, title: data?.title ?? null });
        setInitialActiveContextId(data?.activeContextId ?? null);
        setInitialTargetLocation(data?.inferredTargetFolder ?? null);
        if (data?.targetFolderId) {
          setInitialTargetFolder({
            id: data.targetFolderId,
            title: data.targetFolderTitle ?? null,
          });
          setInitialTargetInherited(false);
        } else if (data?.inferredTargetFolder) {
          setInitialTargetFolder(data.inferredTargetFolder);
          setInitialTargetInherited(true);
        } else {
          setInitialTargetFolder(null);
          setInitialTargetInherited(false);
        }

        clientLogger.info({
          layer: "ui",
          event: "chat_load:ok",
          summary: `loaded ${stored.length} messages for ${conversationId}`,
          attrs: {
            conversation_id: conversationId,
            message_count: stored.length,
          },
        });

        // Every loaded message is already saved — track by DB UUID.
        for (const m of stored as Array<{
          id: string;
          parts?: unknown;
          role?: string;
          metadata?: unknown;
        }>) {
          savedIdsRef.current.add(m.id);
          // Seed the exact persisted baseline. Without this, the first
          // post-reload approval continuation only established a baseline and
          // skipped its PATCH, so the resumed turn vanished on the next reload.
          savedPartsSigRef.current.set(
            m.id,
            JSON.stringify(m.parts ?? []),
          );
          // Seed turn totals so a post-reload continuation ADDS to the
          // persisted usage instead of restarting the sums from zero.
          if (
            m.role === "assistant" &&
            m.metadata &&
            typeof m.metadata === "object"
          ) {
            mergeTurnUsageMetadata(
              usageAccumRef.current,
              m.id,
              m.metadata as Record<string, unknown>,
              Array.isArray(m.parts) ? m.parts : [],
            );
          }
        }

        // Seed per-message stamps from the persisted provider/model so the
        // avatar tooltip shows who actually answered, not the active pick.
        const stampSeed: Record<
          string,
          { providerId: string; modelId: string }
        > = {};
        for (const m of stored as Array<{
          id: string;
          providerId?: string | null;
          modelId?: string | null;
        }>) {
          if (m.providerId && m.modelId) {
            stampSeed[m.id] = { providerId: m.providerId, modelId: m.modelId };
          }
        }
        if (Object.keys(stampSeed).length > 0) {
          seedMessageStamps?.(stampSeed);
        }

        // Per-conversation provider memory:
        //   - Existing messages → restore the most recent stamp.
        //   - No messages yet → reset to the user's settings default.
        const stamped = (stored as Array<{
          providerId?: string | null;
          modelId?: string | null;
        }>).filter((m) => m.providerId && m.modelId);
        const lastStamp = stamped[stamped.length - 1];
        if (skipModelMemory || !restoresModel) {
          // Scribe: the rung fixes the model; the shared slot is not ours.
        } else if (lastStamp?.providerId && lastStamp?.modelId) {
          // Existing conversation: its own stamp wins (per-conversation
          // memory).
          restoreModel(lastStamp.providerId, lastStamp.modelId);
        } else {
          // No stamps (blank/new chat): the user's persisted last
          // EXPLICIT pick outranks the settings default (v3.1 R3 — this
          // fallback previously flipped blank chats to configuration).
          const { lastExplicitProviderId, lastExplicitModelId } =
            useAIChatStore.getState();
          if (lastExplicitProviderId && lastExplicitModelId) {
            restoreModel(lastExplicitProviderId, lastExplicitModelId);
          } else {
            const ai = useSettingsStore.getState().ai;
            if (ai?.providerId && ai?.modelId) {
              restoreModel(ai.providerId, ai.modelId);
            }
          }
        }

        if (stored.length === 0) {
          if (quiet) setMessages([]);
          return;
        }
        const ui = (stored as Array<{
          id: string;
          role: string;
          parts: unknown;
          metadata?: unknown;
          createdAt?: string;
        }>)
          .filter((m) => m.role === "user" || m.role === "assistant")
          .map((m) => ({
            id: m.id,
            role: m.role as "user" | "assistant",
            parts: Array.isArray(m.parts)
              ? normalizePersistedToolParts(m.parts)
              : [{ type: "text" as const, text: "" }],
            // Carry persisted metadata through (AI 3.4): the model-route
            // stamp (and usage) live here — dropping it made every
            // model-switch divider vanish on reload.
            ...(m.metadata != null ? { metadata: m.metadata } : {}),
          }));
        setMessages(ui);
        // The Scribe ledger writes each entry's time in its margin.
        setSavedTimes(
          Object.fromEntries(
            (stored as Array<{ id: string; createdAt?: string }>).flatMap((m) =>
              m.createdAt ? [[m.id, m.createdAt]] : [],
            ),
          ),
        );
      } finally {
        if (!cancelled && !liveTurnElsewhere(conversationId, surfaceId)) {
          setMirroring(false);
          setLoadingInitial(false);
          // Single choke point for every outcome — seeded, empty, or failed.
          // A failed load still releases the gate: the resume then applies to
          // whatever the chat holds, which is the same risk as before this
          // hook existed, and never a permanent stall.
          onHistoryReady?.(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    conversationId,
    setMessages,
    restoreModel,
    reloadNonce,
    surfaceId,
    skipModelMemory,
    seedMessageStamps,
    skipNextLoadRef,
    onHistoryReady,
  ]);

  // ─── Persist-on-finish ───
  const persistTurns = useCallback(async (payload?: PersistFinishPayload) => {
    if (!conversationId || messages.length === 0) return;
    // Two views can re-attach to the same reply after a page reload. Only the
    // turn's owner saves it; this view reloads the saved copy on settle.
    if (liveTurnElsewhere(conversationId, surfaceId)) return;
    for (const m of messages) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      const freshAssistantMatches =
        m.role === "assistant" &&
        payload?.freshAssistant?.id === m.id &&
        Array.isArray(payload.freshAssistant.parts);
      const effectiveParts = stripRevertSnapshotFromParts(
        freshAssistantMatches ? payload.freshAssistant!.parts! : m.parts,
      ) as typeof m.parts;
      // Revert snapshots are client-only: a whole pre-write document per write tool
      // call would bloat every conversation row, and the Undo chip is session-scoped
      // by design (same as the orchestrator's). Stripped here as well as on the wire.
      // Never create OR overwrite an assistant row with an empty turn — see
      // hasPersistableContent. Guards both branches below: the create path
      // (no stray trailing turn) and the continuation PATCH (a good row is
      // never blanked by a stream that died before producing anything).
      if (m.role === "assistant" && !hasPersistableContent(effectiveParts)) {
        continue;
      }
      // Metadata read order (see the read-order comment below): prefer the
      // SDK's fresh onFinish copy, fall back to the closure message. Fold
      // assistant metadata through the per-turn accumulator so multi-request
      // turns persist SUMMED usage and the TERMINAL finishReason — persisting
      // any single request's values misreports the turn.
      let requestMetadata = (
        m as { metadata?: Record<string, unknown> | undefined }
      ).metadata;
      if (
        m.role === "assistant" &&
        payload?.freshAssistant &&
        payload.freshAssistant.id === m.id &&
        payload.freshAssistant.metadata != null
      ) {
        requestMetadata = payload.freshAssistant.metadata as Record<
          string,
          unknown
        >;
      }
      const turnMetadata =
        m.role === "assistant"
          ? mergeTurnUsageMetadata(
              usageAccumRef.current,
              m.id,
              requestMetadata,
              Array.isArray(effectiveParts) ? effectiveParts : [],
            )
          : requestMetadata;
      // Write the FOLDED metadata back into message state so the avatar
      // meter's step chain grows during the turn (owner, 2026-09-22): the
      // SDK deep-merges each request's `segment` over the last, so without
      // this the accumulated `segments[]` exists only in the DB row until a
      // reload. Guarded on a real change so persist → setMessages cannot
      // loop (the parts signature above already dedupes the persist).
      if (m.role === "assistant" && turnMetadata) {
        const merged = turnMetadata as { segments?: unknown[] };
        const current = requestMetadata as { segments?: unknown[] } | undefined;
        if (
          Array.isArray(merged.segments) &&
          merged.segments.length > (current?.segments?.length ?? 0)
        ) {
          const id = m.id;
          type Msg = { id: string; metadata?: unknown };
          (setMessages as (updater: (prev: Msg[]) => Msg[]) => void)(
            (prev) =>
              prev.map((msg) =>
                msg.id === id ? { ...msg, metadata: turnMetadata } : msg,
              ),
          );
        }
      }
      if (savedIdsRef.current.has(m.id)) {
        // Continuation persistence (S4): an approval resume EXTENDS a
        // saved assistant message (resolved approval state + new parts).
        // Detect via a parts signature and PATCH the row; a missing
        // signature (message loaded from history) just sets the baseline.
        if (m.role !== "assistant") continue;
        const sig = JSON.stringify(effectiveParts);
        const prevSig = savedPartsSigRef.current.get(m.id);
        if (prevSig === undefined) {
          savedPartsSigRef.current.set(m.id, sig);
          continue;
        }
        if (prevSig === sig) continue;
        const dbId = dbIdByClientIdRef.current.get(m.id) ?? m.id;
        try {
          const res = await fetch(
            `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(dbId)}`,
            {
              method: "PATCH",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              // Continuation requests carry fresh finish metadata — without
              // this, the row's metadata stays frozen at request #1's values
              // (the bug that hid the 2026-08-08 "length" death).
              body: JSON.stringify({
                parts: effectiveParts,
                textCache: computeTextCache(effectiveParts),
                ...(turnMetadata ? { metadata: turnMetadata } : {}),
              }),
            },
          );
          if (res.ok) savedPartsSigRef.current.set(m.id, sig);
        } catch {
          /* retried on the next finish pass — sig stays stale */
        }
        continue;
      }
      const stamp = getMessageStamp(m.id, { providerId, modelId });
      // Prefer the exact parts the engine sent for a fresh user turn —
      // they reliably include attachment file parts, which AI SDK's
      // in-memory message can drop after the turn. Consumed once.
      let partsToSave: unknown = effectiveParts;
      if (m.role === "user" && pendingUserPartsRef?.current) {
        partsToSave = pendingUserPartsRef.current;
        pendingUserPartsRef.current = null;
      }
      // Forward UIMessage.metadata when present. The chat route's
      // `messageMetadata` callback in toUIMessageStreamResponse populates
      // `metadata.usage` (input/output/total tokens) + `finishReason` on
      // the assistant message — the meter adapter reads those back for
      // per-Connection $ figures.
      //
      // Read order (applied above, before the continuation branch):
      //   1. The fresh assistant from the SDK's onFinish event (when
      //      this is the assistant turn AND payload.freshAssistant
      //      matches by id). The SDK applies metadata to its internal
      //      state object just before firing onFinish, but the React
      //      `messages` array we close over may not have flushed the
      //      change yet. The event payload is fresher.
      //   2. The closure UIMessage's own metadata field as a fallback.
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              // id deliberately omitted — DB generates a UUID
              role: m.role,
              providerId: stamp.providerId,
              modelId: stamp.modelId,
              parts: partsToSave,
              textCache: computeTextCache(partsToSave),
              metadata: turnMetadata ?? undefined,
            }),
          },
        );
        if (res.ok) {
          savedIdsRef.current.add(m.id);
          savedPartsSigRef.current.set(
            m.id,
            JSON.stringify(partsToSave),
          );
          // Capture the DB-generated row id so a later edit/regenerate
          // can resolve this session-created message to its DB anchor.
          try {
            const saved = await res.json();
            const dbId: string | undefined = saved?.data?.id;
            if (dbId) dbIdByClientIdRef.current.set(m.id, dbId);
          } catch {
            /* response body optional — dedup still works via savedIds */
          }
        }
      } catch {
        // Keep id out of saved set so it retries on next persist.
      }
    }

    // Saved: the other views of this chat can load it. Not while the next
    // request of the same turn is already running (a tool result resumes the
    // model at once) — that request's own save settles it.
    // A closed view has no later render to notice the end, so it settles here.
    if (!isActiveRef.current || closedRef.current) settleConversation(conversationId, surfaceId);

    // Auto-title after the first complete turn. Idempotent server-side.
    if (
      conversationId &&
      triedAutoTitleRef.current !== conversationId &&
      messages.some((m) => m.role === "assistant")
    ) {
      triedAutoTitleRef.current = conversationId;
      void (async () => {
        try {
          const r = await fetch(
            `/api/conversations/${encodeURIComponent(conversationId)}/auto-title`,
            { method: "POST", credentials: "include" },
          );
          if (r.ok) {
            const titleBody = await r.json();
            if (titleBody?.data?.title && titleBody?.data?.skipped === false) {
              setTitleOf({ id: conversationId, title: titleBody.data.title });
              onTitleChanged?.(conversationId);
              if (!isActiveRef.current || closedRef.current) settleConversation(conversationId, surfaceId);
            }
          }
        } catch {
          /* silent — retried on next mount */
        }
      })();
    }
  }, [conversationId, messages, getMessageStamp, providerId, modelId, onTitleChanged, pendingUserPartsRef, setMessages, surfaceId]);

  // Only claim the engine's persist ref when actually bound to a
  // conversation. In transient/unbound mode the caller (e.g. ChatViewer
  // in legacy ChatPayload mode) owns the ref, so we must not overwrite
  // it with our no-op persister.
  useEffect(() => {
    if (!conversationId) return;
    persistRef.current = persistTurns;
  }, [persistTurns, persistRef, conversationId]);

  // Truncate (edit/regenerate supersession): resolve the client id to its
  // DB anchor and hide from there onward. Claimed only when bound; the
  // engine's edit/regenerate handlers are otherwise client-only.
  useEffect(() => {
    if (!conversationId || !truncateRef) return;
    truncateRef.current = async (clientId: string, inclusive: boolean) => {
      const dbId = dbIdByClientIdRef.current.get(clientId) ?? clientId;
      try {
        await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/messages/truncate`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fromMessageId: dbId, inclusive }),
          },
        );
      } catch {
        /* best-effort — the new turn still persists; reload reconciles */
      }
    };
  }, [conversationId, truncateRef]);

  // Context marks (CONTEXT-WINDOW-EDITOR-PLAN §4): the server merges one
  // metadata key, so a continuation PATCH and a mark never race.
  useEffect(() => {
    if (!marksRef) return;
    if (!conversationId) {
      marksRef.current = null;
      return;
    }
    marksRef.current = async (clientId, patch) => {
      const dbId = dbIdByClientIdRef.current.get(clientId) ?? clientId;
      try {
        await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(dbId)}/context-marks`,
          {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
          },
        );
        settleConversation(conversationId, surfaceId);
      } catch {
        /* best-effort — the mark already rides in message metadata; the next save carries it */
      }
    };
  }, [conversationId, marksRef, surfaceId]);

  // Live title + deletion, off the cache store's shared event stream. Without
  // it, renaming the underlying ContentNode (mirrored to the Conversation
  // server-side) would not reach an already-open chat, which only fetches
  // `/api/conversations/[id]` on mount. The stream is engagement-gated there.
  useEffect(() => {
    if (!conversationId) return;
    return subscribeConversationEvents((event) => {
      if (event.type === "conversation.updated" && event.conversationId === conversationId) {
        setTitleOf({ id: conversationId, title: event.title ?? null });
      } else if (event.type === "conversation.deleted" && event.conversationId === conversationId) {
        setMissingId(conversationId);
      }
    });
  }, [conversationId]);

  // ─── Mirror: this chat may be open in other places in this tab ───
  // See conversation-mirror.ts. Owner side: publish while streaming.
  useEffect(() => {
    if (!conversationId || !isActive) return;
    publishLiveTurn(conversationId, {
      ownerId: surfaceId,
      messages,
      stamps: Object.fromEntries(
        messages.map((m) => [m.id, getMessageStamp(m.id, { providerId, modelId })]),
      ),
      stop: () => stopRef.current?.(),
    });
  }, [conversationId, isActive, messages, surfaceId, getMessageStamp, providerId, modelId]);

  // Backstop: a turn that ended without a save (an error, say) must not leave
  // the other views waiting. persistTurns settles the normal case sooner.
  useEffect(() => {
    if (!conversationId || isActive) return;
    const timer = setTimeout(() => {
      if (ownLiveTurn(conversationId, surfaceId)) {
        settleConversation(conversationId, surfaceId);
      }
    }, MIRROR_SETTLE_BACKSTOP_MS);
    return () => clearTimeout(timer);
  }, [conversationId, isActive, surfaceId]);

  // Declared before the effect below: on unmount its cleanup runs first.
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);

  // Leaving (unmount, or switching to another chat) gives up the turn, with
  // one exception. A view closed mid-reply still receives the rest and saves
  // it, so while another view shows this chat it keeps the turn and keeps
  // passing the reply on. Giving up early made the others reload before the
  // save, and the question and its answer vanished from them.
  useEffect(() => {
    if (!conversationId) return;
    return () => {
      if (!ownLiveTurn(conversationId, surfaceId)) return;
      // This view is still counted: it stops listening in a later cleanup.
      if (!closedRef.current || !isActiveRef.current || viewCount(conversationId) <= 1) {
        settleConversation(conversationId, surfaceId);
        return;
      }
      const timer = setInterval(() => {
        const turn = ownLiveTurn(conversationId, surfaceId);
        if (!turn) {
          clearInterval(timer);
          return;
        }
        // No render delivers messages any more; the updater form reads them.
        (setMessages as (updater: (prev: unknown[]) => unknown[]) => void)((current) => {
          publishLiveTurn(conversationId, { ...turn, messages: current });
          return current;
        });
      }, CLOSED_VIEW_PUBLISH_MS);
    };
  }, [conversationId, surfaceId, setMessages]);

  // Viewer side: show the owner's turn, then reload what it saved.
  useEffect(() => {
    if (!conversationId) return;
    return subscribeToMirror(conversationId, surfaceId, (event) => {
      if (event.type === "settled") {
        // Keep `mirroring` up until the reload lands: until then these
        // messages carry the owner's ids and cannot be extended from here.
        if (!isActiveRef.current) setReloadNonce((n) => n + 1);
        return;
      }
      setMirroring(true);
      setLoadingInitial(false);
      // Hold the resumable-stream reattach: the owner is already on it.
      onHistoryReady?.(false);
      seedMessageStamps?.(event.turn.stamps);
      setMessages(event.turn.messages);
    });
  }, [conversationId, surfaceId, setMessages, seedMessageStamps, onHistoryReady]);

  const stopMirrored = useCallback(() => {
    if (conversationId) liveTurnElsewhere(conversationId, surfaceId)?.stop();
  }, [conversationId, surfaceId]);

  return {
    loadingInitial,
    savedTimes,
    conversationTitle,
    initialActiveContextId,
    initialTargetFolder,
    initialTargetInherited,
    initialTargetLocation,
    mirroring,
    stopMirrored,
    missing: conversationId !== null && missingId === conversationId,
  };
}
