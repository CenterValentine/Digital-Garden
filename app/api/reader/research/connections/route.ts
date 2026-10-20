/**
 * GET /api/reader/research/connections?key=doi:…&kind=references|citedBy|related[&cursor=&source=]
 *
 * A Work's references, citing works or related works, with which of them
 * the user already has (`saved`, as the Find tab's cards show it).
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { parseIdentifierKey } from "@/lib/domain/research/identifiers";
import { savedRefsFor } from "@/lib/domain/research/server/save";
import { connectionsOf, ResearchError } from "@/lib/domain/research/server/service";

const params = z.object({
  key: z.string().min(3).max(600),
  kind: z.enum(["references", "citedBy", "related"]),
  cursor: z.string().max(2000).optional(),
  source: z.string().max(40).optional(),
});

export const GET = readerRoute("/api/reader/research/connections", async ({ ownerId, request }) => {
  const input = params.parse(Object.fromEntries(request.nextUrl.searchParams));
  const identifier = parseIdentifierKey(input.key);
  if (!identifier) throw new ResearchError("Invalid work key");
  const page = await connectionsOf(ownerId, [identifier], input.kind, { cursor: input.cursor, source: input.source });
  const saved = page.works.length ? await savedRefsFor(ownerId, page.works) : {};
  return { ...page, saved };
});
