import "server-only";

/**
 * "The flashcards on or under a folder": cards whose SOURCE is the folder
 * itself or any live item beneath it.
 *
 * A card's `sourceContentId` is the item it was made from. Cards a Folder
 * Studio chat creates carry the folder (the chat's content); cards made from a
 * note carry that note. Decks are not folder items, so the folder's cards are
 * found by source, never by deck path. Used by the list and count routes so a
 * studio tool's "review existing" and its "are there any?" check agree.
 */

import { collectSubtree } from "@/lib/features/trash/subtree";
import { isUuid } from "@/lib/domain/content/uuid";

/** The folder's own id plus every live descendant's. [] for anything that is not a folder id. */
export async function folderSourceContentIds(folderId: string): Promise<string[]> {
  // A non-UUID in a @db.Uuid filter THROWS rather than matching nothing.
  if (!isUuid(folderId)) return [];
  const rows = await collectSubtree(folderId);
  return rows.filter((row) => row.deletedAt === null).map((row) => row.id);
}
