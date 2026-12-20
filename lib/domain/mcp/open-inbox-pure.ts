/**
 * `garden_open` (MCP-APPS-PLAN §1.5): an AI says "show the user this note".
 * The server cannot reach a Mac, so the request waits in a short-lived inbox
 * and a garden page that is open and in use picks it up.
 *
 * What the user decided (Settings → Links & Desktop → "When an AI wants to show you a note")
 * is read ONCE, when the AI asks, and travels with the request:
 * picking a request up then needs no database read, which is why a garden
 * window can check often without keeping the database awake.
 *
 * The tool reports what actually happened. It cannot know the note opened, so
 * it says "sent" and not "opened", and when nothing could receive the request
 * it says so and gives the link instead (tools report REAL outcomes).
 *
 * Pure (no server imports) so `pnpm mcp:open:check` can run every branch.
 */

import { normalizeWorkspaceRef } from "@/lib/domain/content/open-link";
import type { AiOpenPreference } from "@/lib/domain/content/open-link-preferences";

/** A request nobody picks up lapses; an old "open this" must never fire later. */
export const OPEN_REQUEST_TTL_SECONDS = 10 * 60;
/** "An AI is working with this garden" — makes pages check quickly. */
export const AI_ACTIVE_TTL_SECONDS = 10 * 60;
/** "A garden window is alive": longer than the quiet check interval, with slack. */
export const WINDOW_ALIVE_TTL_SECONDS = 150;
export const POLL_QUIET_MS = 60_000;
export const POLL_ACTIVE_MS = 3_000;
/** A runaway AI can't pile requests up behind the user's back. */
export const MAX_PENDING_OPENS = 5;
export const MAX_TITLE_CHARS = 100;
export const MAX_CLIENT_CHARS = 60;

export type QueuedMode = "ask" | "always";

export interface OpenRequest {
  contentId: string;
  /** Read by the garden when the AI asked; shown in the prompt. */
  title: string;
  /** The token's name ("ChatGPT"); never a person. */
  client: string;
  /** What the user's setting was when the AI asked. */
  mode: QueuedMode;
  /**
   * The workspace (id, or `main`) the AI chose to keep this in. Absent = the
   * window's own. The garden page that picks the request up SENDS the item to
   * that workspace when it is not the one on screen; it never gates the open.
   */
  workspaceId?: string;
  requestedAt: string;
  expiresAt: string;
}

export type OpenDecision = "link-off" | "link-no-window" | "queue";

/**
 * What to do with an AI's request. "Off" and "no window to receive it" both
 * end in a link; only an enabled setting with a live window queues.
 */
export function decideOpen(mode: AiOpenPreference, windowAlive: boolean): OpenDecision {
  if (mode === "off") return "link-off";
  if (!windowAlive) return "link-no-window";
  return "queue";
}

function clean(text: string | undefined, max: number): string {
  const flat = (text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function buildOpenRequest(
  input: { contentId: string; title?: string; client?: string; mode: QueuedMode; workspaceId?: string },
  now: Date
): OpenRequest {
  const workspaceId = normalizeWorkspaceRef(input.workspaceId);
  return {
    contentId: input.contentId,
    title: clean(input.title, MAX_TITLE_CHARS) || "Untitled",
    client: clean(input.client, MAX_CLIENT_CHARS) || "An AI",
    mode: input.mode,
    ...(workspaceId ? { workspaceId } : {}),
    requestedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + OPEN_REQUEST_TTL_SECONDS * 1000).toISOString(),
  };
}

export function isOpenRequestLive(request: OpenRequest, now: Date): boolean {
  return new Date(request.expiresAt).getTime() > now.getTime();
}

/** How soon a page should check again: quickly while an AI is working, rarely otherwise. */
export function pollDelayMs(aiActive: boolean): number {
  return aiActive ? POLL_ACTIVE_MS : POLL_QUIET_MS;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseOpenRequest(raw: string | null | undefined): OpenRequest | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<OpenRequest>;
    if (
      typeof v.contentId !== "string" || !UUID.test(v.contentId) || typeof v.title !== "string" || typeof v.client !== "string" ||
      (v.mode !== "ask" && v.mode !== "always") || typeof v.requestedAt !== "string" || typeof v.expiresAt !== "string"
    ) {
      return null;
    }
    // A workspace reference the page can't use is dropped, never trusted.
    const workspaceId = normalizeWorkspaceRef(v.workspaceId);
    const { workspaceId: _unvalidated, ...rest } = v as OpenRequest;
    return { ...rest, ...(workspaceId ? { workspaceId } : {}) };
  } catch {
    return null;
  }
}

export function inboxKey(prefix: string, userId: string): string {
  return `${prefix}:open-inbox:${userId}`;
}
export function aiActiveKey(prefix: string, userId: string): string {
  return `${prefix}:ai-active:${userId}`;
}
export function windowAliveKey(prefix: string, userId: string): string {
  return `${prefix}:window-alive:${userId}`;
}

export type OpenOutcome = "queued" | "link";
export type LinkReason = "off" | "no-window" | "full" | "unavailable";

/** The sentence an AI reads after asking. It never claims the note opened. */
export function describeOpenOutcome(input: { outcome: OpenOutcome; mode?: QueuedMode; reason?: LinkReason; title: string }): string {
  if (input.outcome === "queued") {
    return input.mode === "always"
      ? `Sent to the user's garden: "${input.title}" opens in their open garden window within about a minute (sooner while they are using it). I can't see whether it did, so don't say it opened; the link below works either way.`
      : `Sent to the user's garden: it asks them whether to open "${input.title}". I can't see their answer; the link below works either way.`;
  }
  switch (input.reason) {
    case "off":
      return `The user has chosen "Don't open anything" for AI opening notes, so nothing was opened. Give them the link below instead.`;
    case "no-window":
      return `No garden window is open and in use right now, so nothing was opened. Give the user the link below.`;
    case "full":
      return `The user already has several open requests waiting, so I didn't add another. Give them the link below.`;
    default:
      return `I can't reach the user's garden window from here, so nothing was opened. Give them the link below.`;
  }
}

