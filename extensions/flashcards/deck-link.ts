/**
 * A link to one deck (#410): `/content?deck=<deck id>`. The id survives a
 * rename or a move. It is built from the page's own origin so it works on
 * every domain the app is served from, and it only selects the deck: nothing
 * is reviewed until the user presses Play.
 */

import { create } from "zustand";

export const DECK_LINK_PARAM = "deck";

export function deckLinkUrl(origin: string, deckId: string): string {
  return `${origin}/content?${DECK_LINK_PARAM}=${encodeURIComponent(deckId)}`;
}

/** The deck id a URL's query names, or null. */
export function readDeckLink(search: string): string | null {
  const value = new URLSearchParams(search).get(DECK_LINK_PARAM)?.trim();
  return value || null;
}

/** Hands the linked deck from the page load to the panel, which may mount later. */
export const useDeckLinkStore = create<{ pendingDeckId: string | null; setPending: (id: string | null) => void }>(
  (set) => ({
    pendingDeckId: null,
    setPending: (pendingDeckId) => set({ pendingDeckId }),
  }),
);
