/** POST /api/reader/research/papers-table { parentId? } — a Papers table for that folder (and below). */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { createPapersTable } from "@/lib/domain/research/server/papers-table";

const body = z.object({ parentId: z.string().uuid().nullable().optional() });

export const POST = readerRoute("/api/reader/research/papers-table", async ({ ownerId, request }) => {
  const input = body.parse(await request.json().catch(() => ({})));
  return createPapersTable(ownerId, input.parentId ?? null);
});
