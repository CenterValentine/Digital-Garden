"use client";

import { useEffect, useMemo } from "react";
import { chipViewOf, detailRowsOf, type ChatLinkRow, type ChipView, type DetailRow } from "@/lib/domain/chat-provenance/view-pure";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ROWS: ChatLinkRow[] = [];

export interface ChatProvenance {
  /** The admin switch, as the server last answered it. Off means nothing below is shown. */
  enabled: boolean;
  rows: ChatLinkRow[];
  /** What the chip and the toolbar mark say, or null when there is nothing to show. */
  view: ChipView | null;
  details: DetailRow[];
}

/**
 * This note's chats, for the chip, the toolbar mark and the Details view. All
 * three read one cached answer, so opening a note asks the server once.
 *
 * Asked again whenever the window comes back to the front, so a chat that wrote
 * the note while you were elsewhere shows up without a reload (the store keeps an
 * answer for 30 seconds, so this is cheap).
 */
export function useChatProvenance(contentId: string | null | undefined): ChatProvenance {
  const real = typeof contentId === "string" && UUID.test(contentId) ? contentId : null;
  const entry = useChatProvenanceStore((state) => (real ? state.byContent[real] : undefined));
  const load = useChatProvenanceStore((state) => state.load);

  useEffect(() => {
    if (!real) return;
    void load(real);
    const again = (): void => {
      if (document.visibilityState === "visible") void load(real);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [real, load]);

  const enabled = entry?.enabled === true;
  const rows = enabled && entry ? entry.rows : NO_ROWS;
  return useMemo(() => ({ enabled, rows, view: chipViewOf(rows), details: detailRowsOf(rows) }), [enabled, rows]);
}
