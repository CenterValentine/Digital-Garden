/**
 * POST /api/reader/research/hypothesis { parentId? } — import the user's
 * Hypothesis annotations (lib/domain/research/server/hypothesis.ts): onto
 * saved Works where the page is one, otherwise into notes under `parentId`.
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { importHypothesis } from "@/lib/domain/research/server/hypothesis";

const body = z.object({ parentId: z.string().uuid().nullable().optional() });

export const maxDuration = 300;

export const POST = readerRoute("/api/reader/research/hypothesis", async ({ ownerId, request }) => {
  const input = body.parse(await request.json().catch(() => ({})));
  return importHypothesis(ownerId, input.parentId ?? null);
});
