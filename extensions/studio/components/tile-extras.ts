/**
 * Per-tool extras shown inside an open tile, beside Run.
 *
 * The grid stays registry-driven; a tool that needs a control the registry
 * can't describe (not a chat prompt, not a background run) names a component
 * here, keyed by tool id. The component gets the open folder's id.
 *
 * Flashcards' "review existing" lives here for now; like the tile itself, the
 * intended end state is for the flashcards extension to contribute it.
 */

import type { ComponentType } from "react";
import { FlashcardsReviewExisting } from "./FlashcardsReviewExisting";

export const STUDIO_TILE_EXTRAS: Readonly<
  Record<string, ComponentType<{ folderId: string }>>
> = {
  flashcards: FlashcardsReviewExisting,
};
