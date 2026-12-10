/** POST /api/reader/research/follows/[contentId]/seen — mark what's new as seen. */

import { readerRouteWithParams } from "@/lib/domain/reader/server/route";
import { markFollowSeen } from "@/lib/domain/research/server/follows";

export const POST = readerRouteWithParams<{ contentId: string }, unknown>("/api/reader/research/follows/[contentId]/seen", async ({ ownerId, params }) => ({
  follow: await markFollowSeen(ownerId, params.contentId),
}));
