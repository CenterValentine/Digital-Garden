/** GET /api/reader/research/zotero/collections — the user's Zotero collections, live (for "Save to Zotero"). */

import { readerRoute } from "@/lib/domain/reader/server/route";
import { listZoteroCollections } from "@/lib/domain/research/server/zotero";

export const GET = readerRoute("/api/reader/research/zotero/collections", async ({ ownerId }) => ({
  collections: await listZoteroCollections(ownerId),
}));
