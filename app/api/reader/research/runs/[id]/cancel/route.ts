/** POST /api/reader/research/runs/[id]/cancel — stop a run between steps. */

import { readerRouteWithParams } from "@/lib/domain/reader/server/route";
import { cancelRun } from "@/lib/domain/research/server/ask";

export const POST = readerRouteWithParams<{ id: string }, unknown>("/api/reader/research/runs/[id]/cancel", async ({ ownerId, params }) =>
  cancelRun(ownerId, params.id)
);
