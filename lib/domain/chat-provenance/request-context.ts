import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { extractChatIdentity, UNKNOWN_CHAT, type ChatIdentity } from "./identity-pure";

/**
 * The chat behind the MCP request being served, carried to the tool handlers.
 *
 * The route reads the request's `_meta` once, before the SDK does, and runs the
 * handler inside this store; the one central seam that already notes "an AI
 * edited this item" (`notePresence` in lib/domain/mcp/server.ts) reads it back.
 * That keeps the identity out of every tool's arguments, and off the model's
 * side of the conversation entirely.
 *
 * AsyncLocalStorage is what the route's logger trace already relies on to reach
 * the tools, so it crosses the same boundary.
 */

const store = new AsyncLocalStorage<ChatIdentity>();

/** Bodies larger than this are not read for an identity (a note write that big is not a real case). */
const MAX_IDENTITY_BODY_BYTES = 2_000_000;

export function runWithChatIdentity<T>(identity: ChatIdentity, fn: () => T): T {
  return store.run(identity, fn);
}

/** The identity of the current MCP request; "other, no id" outside one. */
export function currentChatIdentity(): ChatIdentity {
  return store.getStore() ?? UNKNOWN_CHAT;
}

/**
 * Read the chat identity off a request WITHOUT consuming it: works on a clone, only
 * for a POST whose body mentions `tools/call`, and reads nothing but `params._meta`.
 * Never throws; anything unreadable is "other, no id".
 */
export async function readChatIdentity(req: Request): Promise<ChatIdentity> {
  const userAgent = req.headers.get("user-agent");
  try {
    if (req.method !== "POST") return extractChatIdentity({ meta: null, userAgent });
    const length = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(length) && length > MAX_IDENTITY_BODY_BYTES) return extractChatIdentity({ meta: null, userAgent });
    const text = await req.clone().text();
    if (!text.includes("tools/call")) return extractChatIdentity({ meta: null, userAgent });
    const parsed: unknown = JSON.parse(text);
    const calls = (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (m): m is { method: string; params?: { _meta?: unknown } } =>
        !!m && typeof m === "object" && (m as { method?: unknown }).method === "tools/call"
    );
    // One call per request is the norm. With several in one batch there is no single chat to name.
    const meta = calls.length === 1 ? calls[0].params?._meta : null;
    return extractChatIdentity({ meta, userAgent });
  } catch {
    return extractChatIdentity({ meta: null, userAgent });
  }
}
