/** GET /api/reader/research/runs — the user's recent Ask runs, newest first. */

import { readerRoute } from "@/lib/domain/reader/server/route";
import { listRuns } from "@/lib/domain/research/server/ask";

export const GET = readerRoute("/api/reader/research/runs", async ({ ownerId }) => ({ runs: await listRuns(ownerId, "ask") }));
