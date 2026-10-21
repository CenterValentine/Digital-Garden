/**
 * POST /api/reader/research/follows
 *   { kind: "search", scope, text, parentId? } → a followed-search node
 *   { kind: "citations", contentId }           → follow a saved Work's citations
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { followCitations, followSearch } from "@/lib/domain/research/server/follows";

const body = z.union([
  z.object({ kind: z.literal("search"), scope: z.string().max(60), text: z.string().min(1).max(500), parentId: z.string().uuid().nullable().optional() }),
  z.object({ kind: z.literal("citations"), contentId: z.string().uuid() }),
]);

export const maxDuration = 120;

export const POST = readerRoute("/api/reader/research/follows", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  return input.kind === "search"
    ? followSearch({ ownerId, scopeId: input.scope, text: input.text, parentId: input.parentId })
    : followCitations(ownerId, input.contentId);
});
