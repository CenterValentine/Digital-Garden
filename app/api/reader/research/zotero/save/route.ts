/**
 * POST /api/reader/research/zotero/save { contentId, collectionKey? } — create
 * a saved Work as a new Zotero item (create-only; never edits Zotero's items).
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { saveToZotero } from "@/lib/domain/research/server/zotero";

const body = z.object({
  contentId: z.string().uuid(),
  collectionKey: z.string().regex(/^[A-Z0-9]{8}$/).nullable().optional(),
});

export const POST = readerRoute("/api/reader/research/zotero/save", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  return saveToZotero(ownerId, input.contentId, input.collectionKey ?? null);
});
