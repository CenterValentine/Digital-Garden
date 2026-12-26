import { create } from "zustand";
import type { ChatLinkRow } from "@/lib/domain/chat-provenance/view-pure";

/**
 * The browser's copy of "which chats wrote this note" (CHAT-PROVENANCE-PLAN).
 *
 * Fetched from its own owner-only endpoint, NOT from the content API: that API
 * feeds published pages, shares and exports, and the leak gate keeps the chat
 * link out of it. So the answer arrives just after the note does. The chip is
 * laid over the breadcrumb out of flow, so a late arrival moves nothing; it
 * only fades in.
 *
 * IN MEMORY ONLY, on purpose. Nothing here is persisted: browser storage is
 * shared by every account that signs in on this browser, and a chat link is the
 * one thing that must not carry over. `forgetChatProvenanceBrowserState` is wired
 * into `forgetAccountBrowserState` so a sign-out or sign-up starts clean.
 */

/** How long an answer is trusted before the next mount asks again. */
const FRESH_MS = 30_000;

/**
 * How long "the admin switch is off" is trusted. The switch ships off and the
 * owner is the only user, so without this every note open would send a request
 * that can only answer "off". Turning the switch on reaches an open tab within
 * this window (or at once on a reload).
 */
const SWITCH_OFF_MS = 5 * 60_000;

interface Entry {
  /** The admin switch, as the server last answered it. */
  enabled: boolean;
  rows: ChatLinkRow[];
  at: number;
}

interface ChatProvenanceState {
  byContent: Record<string, Entry | undefined>;
  /** Until this time, skip asking: the server last said the switch is off. 0 = ask. */
  switchOffUntil: number;
  /** The note whose "Written by" details the chip asked the right sidebar to show. */
  detailsFor: string | null;
  load: (contentId: string, options?: { force?: boolean }) => Promise<void>;
  /** Clear one chat (`id`) or all of this note's. True when the server agreed. */
  clear: (contentId: string, id?: string) => Promise<boolean>;
  /** Attach a pasted chat address to this note. The server judges it again; `message` says why when it refuses. */
  link: (contentId: string, url: string) => Promise<{ ok: boolean; message?: string }>;
  askForDetails: (contentId: string) => void;
  dismissDetails: () => void;
}

const inFlight = new Map<string, Promise<void>>();

const endpoint = (contentId: string): string => `/api/chat-provenance/${encodeURIComponent(contentId)}`;

export const useChatProvenanceStore = create<ChatProvenanceState>()((set, get) => ({
  byContent: {},
  switchOffUntil: 0,
  detailsFor: null,

  load: (contentId, options) => {
    if (!options?.force && get().switchOffUntil > Date.now()) return Promise.resolve();
    const known = get().byContent[contentId];
    if (!options?.force && known && Date.now() - known.at < FRESH_MS) return Promise.resolve();
    const pending = inFlight.get(contentId);
    if (pending) return pending;

    const request = fetch(endpoint(contentId), { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { success?: boolean; data?: { enabled?: boolean; links?: ChatLinkRow[] } } | null) => {
        // A failed or malformed answer changes nothing: the chip stays as it was and the next mount asks again.
        if (!body?.success || !Array.isArray(body.data?.links)) return;
        const entry: Entry = { enabled: body.data.enabled === true, rows: body.data.links, at: Date.now() };
        set((state) => ({
          byContent: { ...state.byContent, [contentId]: entry },
          switchOffUntil: entry.enabled ? 0 : Date.now() + SWITCH_OFF_MS,
        }));
      })
      .catch(() => undefined)
      .finally(() => {
        inFlight.delete(contentId);
      });
    inFlight.set(contentId, request);
    return request;
  },

  clear: async (contentId, id) => {
    try {
      const query = id ? `?id=${encodeURIComponent(id)}` : "";
      const response = await fetch(`${endpoint(contentId)}${query}`, { method: "DELETE", credentials: "include" });
      if (!response.ok) return false;
    } catch {
      return false;
    }
    set((state) => {
      const entry = state.byContent[contentId];
      if (!entry) return state;
      const rows = id ? entry.rows.filter((row) => row.id !== id) : [];
      return { byContent: { ...state.byContent, [contentId]: { ...entry, rows, at: Date.now() } } };
    });
    return true;
  },

  link: async (contentId, url) => {
    const failed = { ok: false, message: "The link could not be saved." };
    try {
      const response = await fetch(endpoint(contentId), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { links?: ChatLinkRow[] };
        error?: { message?: string };
      } | null;
      const links = body?.data?.links;
      if (!response.ok || !body?.success || !Array.isArray(links)) return { ok: false, message: body?.error?.message ?? failed.message };
      set((state) => ({
        byContent: { ...state.byContent, [contentId]: { enabled: true, rows: links, at: Date.now() } },
        switchOffUntil: 0,
      }));
      return { ok: true };
    } catch {
      return failed;
    }
  },

  askForDetails: (contentId) => set({ detailsFor: contentId }),
  dismissDetails: () => set({ detailsFor: null }),
}));

/** Sign-out and sign-up call this (via `forgetAccountBrowserState`): the next account starts with no chat links. */
export function forgetChatProvenanceBrowserState(): void {
  inFlight.clear();
  useChatProvenanceStore.setState({ byContent: {}, switchOffUntil: 0, detailsFor: null });
}
