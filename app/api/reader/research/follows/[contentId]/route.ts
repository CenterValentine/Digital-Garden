/**
 * GET    /api/reader/research/follows/[contentId] — the follow (null when none)
 * DELETE /api/reader/research/follows/[contentId] — stop following
 */

import { readerRouteWithParams } from "@/lib/domain/reader/server/route";
import { getFollow, unfollow } from "@/lib/domain/research/server/follows";

export const GET = readerRouteWithParams<{ contentId: string }, unknown>("/api/reader/research/follows/[contentId]", async ({ ownerId, params }) => ({
  follow: await getFollow(ownerId, params.contentId),
}));

export const DELETE = readerRouteWithParams<{ contentId: string }, unknown>("/api/reader/research/follows/[contentId]", async ({ ownerId, params }) => {
  await unfollow(ownerId, params.contentId);
  return { follow: null };
});
