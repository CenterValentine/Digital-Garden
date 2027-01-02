/**
 * Conversation mirror — one chat, shown in several places in the same tab.
 *
 * The sidebar panel, the full-page viewer and every chat block in a note each
 * mount their OWN `useChat` over the same Conversation. Without this module
 * they cannot see each other, and two things go wrong:
 *
 *   1. A reply streaming in one place is invisible in the others until reload.
 *   2. A place that mounts mid-reply re-attaches to the server's resumable
 *      stream, finishes it, and persists the answer a SECOND time. Starting a
 *      chat from a note does exactly this: the sidebar picks up the new
 *      conversation as its tab while the first reply is still arriving.
 *
 * So a turn has ONE owner: the surface that sent it. The owner publishes its
 * transcript while it streams; the others show that and neither load, resume
 * nor persist. When the owner has saved the turn it settles, and the others
 * reload from the server — which also gives them the database ids they need
 * to edit or extend those messages.
 *
 * Same tab only, by design: another tab or device reads the saved transcript
 * when it loads the chat, as before.
 *
 * Pure module state (no React, no imports), pinned by
 * `pnpm conversation:mirror:check`.
 */

export interface LiveTurn {
  /** The surface that sent this turn and will persist it. */
  ownerId: string;
  /** The owner's transcript, as rendered (AI SDK UIMessage[]). */
  messages: unknown[];
  /** Which model answers each message, for the avatars. */
  stamps: Record<string, { providerId: string; modelId: string }>;
  /** Stops the owner's stream, so Stop works from any view. */
  stop: () => void;
}

export type MirrorEvent =
  | { type: "live"; turn: LiveTurn }
  /** The saved transcript changed; reload it. */
  | { type: "settled" };

type Listener = (event: MirrorEvent) => void;

const liveTurns = new Map<string, LiveTurn>();
const listeners = new Map<string, Map<string, Listener>>();

let surfaceCount = 0;

/**
 * An id for one mounted chat surface. Not `useId()`: chat blocks render in
 * their own React roots, and separate roots hand out the same ids.
 */
export function createChatSurfaceId(): string {
  surfaceCount += 1;
  return `chat-surface-${surfaceCount}`;
}

function notifyOthers(
  conversationId: string,
  senderId: string,
  event: MirrorEvent,
): void {
  const forConversation = listeners.get(conversationId);
  if (!forConversation) return;
  for (const [surfaceId, listener] of Array.from(forConversation)) {
    if (surfaceId !== senderId) listener(event);
  }
}

/** The turn another surface is streaming right now, or null. */
export function liveTurnElsewhere(
  conversationId: string,
  surfaceId: string,
): LiveTurn | null {
  const turn = liveTurns.get(conversationId);
  return turn && turn.ownerId !== surfaceId ? turn : null;
}

/**
 * Publish the owner's transcript. Returns false, changing nothing, when
 * another surface already owns a live turn in this conversation.
 */
export function publishLiveTurn(
  conversationId: string,
  turn: LiveTurn,
): boolean {
  if (liveTurnElsewhere(conversationId, turn.ownerId)) return false;
  liveTurns.set(conversationId, turn);
  notifyOthers(conversationId, turn.ownerId, { type: "live", turn });
  return true;
}

/**
 * The saved transcript changed (a turn finished saving, a mark was set, the
 * owner went away). Ends the sender's live turn if it had one. A surface
 * that is NOT the owner cannot end the owner's turn.
 */
export function settleConversation(
  conversationId: string,
  surfaceId: string,
): void {
  if (liveTurnElsewhere(conversationId, surfaceId)) return;
  liveTurns.delete(conversationId);
  notifyOthers(conversationId, surfaceId, { type: "settled" });
}

/** True while any surface in this tab is streaming into the conversation. */
export function hasLiveTurn(conversationId: string): boolean {
  return liveTurns.has(conversationId);
}

/** The turn this surface is streaming into the conversation, or null. */
export function ownLiveTurn(
  conversationId: string,
  surfaceId: string,
): LiveTurn | null {
  const turn = liveTurns.get(conversationId);
  return turn?.ownerId === surfaceId ? turn : null;
}

/** How many surfaces in this tab are showing the conversation. */
export function viewCount(conversationId: string): number {
  return listeners.get(conversationId)?.size ?? 0;
}

export function subscribeToMirror(
  conversationId: string,
  surfaceId: string,
  listener: Listener,
): () => void {
  const forConversation = listeners.get(conversationId) ?? new Map();
  forConversation.set(surfaceId, listener);
  listeners.set(conversationId, forConversation);
  return () => {
    const current = listeners.get(conversationId);
    if (!current || current.get(surfaceId) !== listener) return;
    current.delete(surfaceId);
    if (current.size === 0) listeners.delete(conversationId);
  };
}
