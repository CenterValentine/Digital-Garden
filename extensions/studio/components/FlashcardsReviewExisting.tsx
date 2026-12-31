/**
 * "Review existing flashcards" — the Flashcards tile's second option.
 *
 * The tile's description promises "or open an existing one", but Run only
 * generates. This opens the review overlay on the cards made on or under the
 * open folder (cards a studio chat made carry the folder; cards from a note
 * carry the note), through the same overlay the Flashcards panel's Play uses.
 *
 * It counts first, so a folder with nothing to review shows that plainly and
 * the button never fires on an empty set. The launcher keeps a toast as the
 * backstop for a count that went stale.
 *
 * Mounted only while the tile is open, so every open asks again.
 */

"use client";

import { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";
import { useIsExtensionEnabled } from "@/lib/extensions/client-registry";
import { FLASHCARDS_EXTENSION_ID } from "@/extensions/flashcards/manifest";
import {
  FLASHCARD_CHANGED_EVENT,
  FLASHCARD_REVIEW_FOLDER_EVENT,
  type FlashcardReviewFolderEventDetail,
} from "@/extensions/flashcards/events";

interface CountResult {
  forFolderId: string;
  /** null when the count could not be read: the button stays usable. */
  count: number | null;
}

export function FlashcardsReviewExisting({ folderId }: { folderId: string }) {
  const enabled = useIsExtensionEnabled(FLASHCARDS_EXTENSION_ID);
  const [result, setResult] = useState<CountResult | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  // Cards made or deleted while the tile is open (a chat proposal, the panel).
  useEffect(() => {
    const bump = () => setRefreshKey((k) => k + 1);
    window.addEventListener(FLASHCARD_CHANGED_EVENT, bump);
    return () => window.removeEventListener(FLASHCARD_CHANGED_EVENT, bump);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(`/api/flashcards/count?sourceFolderId=${encodeURIComponent(folderId)}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json();
        const count =
          res.ok && body?.success && typeof body.data?.count === "number"
            ? (body.data.count as number)
            : null;
        setResult({ forFolderId: folderId, count });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ forFolderId: folderId, count: null });
      });
    return () => controller.abort();
  }, [enabled, folderId, refreshKey]);

  if (!enabled) return null;

  const loading = result?.forFolderId !== folderId;
  const count = loading ? null : result.count;
  const none = count === 0;

  const review = () => {
    const detail: FlashcardReviewFolderEventDetail = { folderId };
    window.dispatchEvent(new CustomEvent(FLASHCARD_REVIEW_FOLDER_EVENT, { detail }));
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={loading || none}
        onClick={review}
        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-black/10 text-xs text-gray-600 transition-colors hover:border-gold-primary/40 hover:bg-gold-primary/10 hover:text-gold-primary disabled:cursor-default disabled:opacity-50 disabled:hover:border-black/10 disabled:hover:bg-transparent disabled:hover:text-gray-600 dark:border-white/10 dark:text-gray-300 dark:disabled:hover:border-white/10 dark:disabled:hover:text-gray-300"
      >
        <BookOpen className="h-3 w-3" />
        Review existing flashcards
        {count ? (
          <span className="text-[10px] text-gray-400 dark:text-gray-500">· {count}</span>
        ) : null}
      </button>
      {none && (
        <p className="mt-1 px-1 text-[11px] text-gray-400 dark:text-gray-500">
          No flashcards on or under this folder yet — run the tool above to make some.
        </p>
      )}
    </div>
  );
}
