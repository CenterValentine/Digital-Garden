"use client";

/**
 * On a page load with a deck link, shows the Flashcards panel; the panel then
 * selects the deck. Renders nothing.
 */

import { useEffect } from "react";
import { getUrlArrivalSnapshot } from "@/lib/domain/content/url-arrival";
import { resolveLeftPanelMode } from "@/lib/domain/content/left-panel-mode";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { readDeckLink, useDeckLinkStore } from "../deck-link";
import { FLASHCARDS_VIEW_KEY } from "../manifest";

export function FlashcardDeckLinkOpener() {
  useEffect(() => {
    const deckId = readDeckLink(window.location.search);
    if (!deckId) return;
    useDeckLinkStore.getState().setPending(deckId);
    useLeftPanelViewStore.getState().setActiveView(FLASHCARDS_VIEW_KEY);
    // A collapsed panel would hide the deck the link asked for.
    const panel = useLeftPanelCollapseStore.getState();
    const drawn = resolveLeftPanelMode({
      mode: panel.mode,
      settled: panel.settled,
      urlArrival: getUrlArrivalSnapshot(),
      mobileLayout: false,
    });
    if (drawn !== "full") panel.setMode("full");
  }, []);
  return null;
}
