/**
 * GET /api/reader/research/fulltext?contentId=… — a saved paper's reflowable
 * full text as HTML sections (lib/domain/research/server/fulltext.ts):
 * Europe PMC JATS, else arXiv's HTML. Fetched on demand, never stored; the
 * reader renders the sections as a book.
 */

import { z } from "zod";
import { prisma } from "@/lib/database/client";
import { isUuid } from "@/lib/domain/content/uuid";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { FullTextUnavailable, loadFullText } from "@/lib/domain/research/server/fulltext";
import { researchContext } from "@/lib/domain/research/server/context";
import { ResearchError } from "@/lib/domain/research/server/service";
import type { WorkIdentifiers } from "@/lib/domain/research/types";

const params = z.object({ contentId: z.string().refine(isUuid, "Not a content id") });

export const GET = readerRoute("/api/reader/research/fulltext", async ({ ownerId, request }) => {
  const { contentId } = params.parse(Object.fromEntries(request.nextUrl.searchParams));
  const meta = await prisma.workMeta.findFirst({
    where: { contentId, ownerId, content: { deletedAt: null } },
    select: { identifiers: true },
  });
  if (!meta) throw new ResearchError("This item isn't a saved research work", 404);
  try {
    const ctx = await researchContext(ownerId);
    return await loadFullText((meta.identifiers ?? {}) as WorkIdentifiers, { courtListenerKey: ctx.credential("courtlistener") });
  } catch (error) {
    if (error instanceof FullTextUnavailable) throw new ResearchError(error.message, 404);
    throw error;
  }
});
