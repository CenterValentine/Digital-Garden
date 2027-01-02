"use client";

/**
 * FlashcardSelectionLauncher (Epoch 19, Sprint 8)
 *
 * Listens for `dg:flashcard-launch` (emitted by the FlashcardSelect
 * mark on Ctrl/Cmd+Click) and mounts FlashcardReviewOverlay scoped
 * to the requested deck — and to a specific card when the mark
 * carried a `data-flashcard-id`.
 *
 * Why a separate launcher component vs reusing the inline overlay
 * mounted in FlashcardEmbedNodeView: highlights can live in any
 * paragraph of any note. There's no flashcardEmbed block on the
 * page to anchor the overlay to. So we mount the overlay at the
 * extension level (globalDialogs) and let any highlight click open
 * it.
 *
 * When `flashcardId` is present, we pass it as a single-element
 * `cardIds` filter on the FlashcardReviewOverlay's queue filter so
 * the user lands on that exact card. When it's null (POST was still
 * in flight or failed to wire the id back into the marks), we fall
 * back to the deck-wide queue — the highlight is still useful as a
 * "study this deck" gesture.
 *
 * It also answers `dg:flashcards-review-folder` (Folder Studio's "Review
 * existing"): it loads the cards made on or under that folder and reviews
 * them, the same session the Flashcards panel's Play opens. An empty folder
 * says so rather than opening an empty overlay.
 */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { FlashcardDto } from "@/lib/domain/flashcards";
import {
  FLASHCARD_REVIEW_FOLDER_EVENT,
  FLASHCARD_REVIEW_SESSION_LIMIT,
  type FlashcardReviewFolderEventDetail,
} from "../events";
import { FlashcardReviewOverlay } from "./FlashcardReviewOverlay";
import type { FlashcardReviewFilter } from "./FlashcardReviewOverlay";

interface LaunchDetail {
  deckId: string;
  flashcardId: string | null;
}

function isLaunchDetail(value: unknown): value is LaunchDetail {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.deckId === "string" &&
    (v.flashcardId === null || typeof v.flashcardId === "string")
  );
}

function isFolderDetail(value: unknown): value is FlashcardReviewFolderEventDetail {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as Record<string, unknown>).folderId === "string"
  );
}

/** The folder's cards, or null when the request failed (already toasted). */
async function loadFolderCards(folderId: string): Promise<FlashcardDto[] | null> {
  try {
    const params = new URLSearchParams({
      sourceFolderId: folderId,
      limit: String(FLASHCARD_REVIEW_SESSION_LIMIT),
    });
    const response = await fetch(`/api/flashcards?${params.toString()}`, {
      credentials: "include",
    });
    const result = await response.json();
    if (!response.ok || !result?.success) {
      throw new Error(result?.error?.message || "Failed to load cards");
    }
    return (result.data as FlashcardDto[]).filter(
      (card) => card.reviewStatus !== "archived",
    );
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Failed to load cards");
    return null;
  }
}

export function FlashcardSelectionLauncher() {
  const [filter, setFilter] = useState<FlashcardReviewFilter | null>(null);
  // A pre-loaded session (a folder's cards) — the overlay's `cards` path.
  const [folderCards, setFolderCards] = useState<FlashcardDto[] | null>(null);

  const close = useCallback(() => {
    setFilter(null);
    setFolderCards(null);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!isFolderDetail(detail)) return;
      void loadFolderCards(detail.folderId).then((cards) => {
        if (!cards) return;
        // The tile disables itself when it counted none, so this is the
        // backstop: a card deleted since the count, or a stale tile.
        if (cards.length === 0) {
          toast.message("No flashcards to review here", {
            description: "Nothing has been made on or under this folder yet.",
          });
          return;
        }
        setFilter(null);
        setFolderCards(cards);
      });
    };
    window.addEventListener(FLASHCARD_REVIEW_FOLDER_EVENT, handler);
    return () => window.removeEventListener(FLASHCARD_REVIEW_FOLDER_EVENT, handler);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!isLaunchDetail(detail)) return;
      setFolderCards(null);
      setFilter({
        deckId: detail.deckId,
        // Scope to a single card when the mark carried an id. The
        // overlay handles both the "single card" and "deck-wide"
        // shapes through the same FlashcardReviewFilter contract.
        cardIds: detail.flashcardId ? [detail.flashcardId] : undefined,
      });
    };
    window.addEventListener("dg:flashcard-launch", handler);
    return () => {
      window.removeEventListener("dg:flashcard-launch", handler);
    };
  }, []);

  // Overlay is controlled via the `open` prop. We render it always
  // (cheap when closed) so the mount-on-open animation lands cleanly.
  return (
    <FlashcardReviewOverlay
      filter={filter ?? undefined}
      cards={folderCards ?? undefined}
      mode="front_to_back"
      open={filter !== null || folderCards !== null}
      onClose={close}
      onCardUpdated={() => {
        // The launcher is presentational — it doesn't track the
        // editor's local card cache. The FSRS write lands server-side
        // via the overlay's own rating handlers; surrounding embed
        // blocks re-fetch on their next mount.
      }}
    />
  );
}
