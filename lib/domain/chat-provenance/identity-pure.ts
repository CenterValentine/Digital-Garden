/**
 * Chat provenance — who is calling, and which chat (CHAT-PROVENANCE-PLAN, P4-1).
 *
 * PURE: no I/O, so `scripts/validate-chat-provenance.ts` can run it. Turns what a
 * client put on one MCP request (the `params._meta` of a `tools/call`, plus the
 * user-agent) into a `ChatIdentity`.
 *
 * The rule the whole feature rests on: an id counts ONLY when the client sent it
 * in a field it fills in itself. What a model says about its own conversation is
 * never read here (a model can invent an address that passes every format check).
 *
 * What P4-0 established (Codex, two threads; see the plan):
 *   - `_meta.threadId` is the thread. `sessionId` and the ids inside
 *     `x-codex-turn-metadata` (a JSON string) are the same value, and it equals
 *     the id in the link the app copies (`codex://threads/<id>`).
 *   - `windowId`, `callId`, `itemId`, the turn id and `progressToken` are NOT
 *     chat ids and are never read.
 *   - ChatGPT's `_meta["openai/session"]` is documented as a per-conversation
 *     key; unconfirmed until the production probe runs, so it groups notes and
 *     builds no link.
 * Everything else is unknown until the production probe has run, so the vendor
 * falls back to the user-agent and the chat id to null (the chip then offers
 * "Switch to <app>" and nothing that could be wrong).
 */

import { createHash } from "node:crypto";

export const CHAT_VENDORS = ["codex", "claude", "chatgpt", "other"] as const;
export type ChatVendor = (typeof CHAT_VENDORS)[number];

export interface ChatIdentity {
  vendor: ChatVendor;
  /** The id the client sent for this chat, or null. Held only in the private table; never logged. */
  chatId: string | null;
  /** The address that opens the chat, built from `chatId` where the vendor documents one; else null. */
  url: string | null;
}

export const UNKNOWN_CHAT: ChatIdentity = { vendor: "other", chatId: null, url: null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A grouping key the vendor chose: printable, no spaces, bounded. */
const OPAQUE_KEY = /^[\x21-\x7e]{6,200}$/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Codex's turn metadata arrives as a JSON string; accept an object too, in case that changes. */
function codexTurnMetadata(meta: Record<string, unknown>): Record<string, unknown> | null {
  const raw = meta["x-codex-turn-metadata"];
  if (typeof raw === "string") {
    try {
      return asRecord(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return asRecord(raw);
}

function uuidOrNull(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value.trim()) ? value.trim().toLowerCase() : null;
}

/** `codex://threads/<id>` — the only link built today (the plan's F-facts; P4-0 confirmed the id). */
export function buildCodexThreadUrl(threadId: string): string | null {
  const id = uuidOrNull(threadId);
  return id ? `codex://threads/${id}` : null;
}

/** Vendor from the user-agent alone, for a request that carries no identity fields. */
export function vendorFromUserAgent(userAgent: string | null | undefined): ChatVendor {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.includes("codex")) return "codex";
  if (ua.includes("openai") || ua.includes("chatgpt")) return "chatgpt";
  if (ua.includes("claude") || ua.includes("anthropic")) return "claude";
  return "other";
}

/**
 * The chat behind one MCP request. Never throws; anything unrecognised is the
 * vendor from the user-agent with no chat id.
 */
export function extractChatIdentity(input: { meta: unknown; userAgent?: string | null }): ChatIdentity {
  const meta = asRecord(input.meta);
  const fallbackVendor = vendorFromUserAgent(input.userAgent);
  if (!meta) return { vendor: fallbackVendor, chatId: null, url: null };

  // Codex: `threadId`, else the id inside its turn metadata. Never windowId/callId/itemId/turn_id.
  const turn = codexTurnMetadata(meta);
  const codexId = uuidOrNull(meta.threadId) ?? uuidOrNull(turn?.thread_id) ?? uuidOrNull(meta.sessionId) ?? uuidOrNull(turn?.session_id);
  if (codexId) return { vendor: "codex", chatId: codexId, url: buildCodexThreadUrl(codexId) };
  if (turn) return { vendor: "codex", chatId: null, url: null };

  // ChatGPT: a per-conversation key. Groups notes; builds no link.
  const session = meta["openai/session"];
  if (typeof session === "string" && OPAQUE_KEY.test(session.trim())) {
    return { vendor: "chatgpt", chatId: session.trim(), url: null };
  }

  return { vendor: fallbackVendor, chatId: null, url: null };
}

/**
 * The stable key a row is matched on: a hash of the vendor and the chat id, so the
 * same chat updating the same note is one row. "" means the client sent no id
 * (every such write by a vendor on a note is one row, which is all that can be said).
 */
export function chatKeyOf(identity: ChatIdentity): string {
  if (!identity.chatId) return "";
  return createHash("sha256").update(`${identity.vendor}:${identity.chatId}`).digest("hex").slice(0, 32);
}
