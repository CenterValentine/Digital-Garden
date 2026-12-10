/** POST /api/reader/research/follows/[contentId]/check — look for what's new now. */

import { readerRouteWithParams } from "@/lib/domain/reader/server/route";
import { checkFollow } from "@/lib/domain/research/server/follows";

export const maxDuration = 120;

export const POST = readerRouteWithParams<{ contentId: string }, unknown>("/api/reader/research/follows/[contentId]/check", async ({ ownerId, params }) => ({
  follow: await checkFollow(ownerId, params.contentId),
}));
