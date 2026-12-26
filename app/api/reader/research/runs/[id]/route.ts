/** GET /api/reader/research/runs/[id] — one run's status, progress and outcome. */

import { readerRouteWithParams } from "@/lib/domain/reader/server/route";
import { getRun } from "@/lib/domain/research/server/ask";

export const GET = readerRouteWithParams<{ id: string }, unknown>("/api/reader/research/runs/[id]", async ({ ownerId, params }) =>
  getRun(ownerId, params.id)
);
