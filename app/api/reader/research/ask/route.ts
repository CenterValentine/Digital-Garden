/**
 * POST /api/reader/research/ask { question, scope?, parentId? } — start Ask
 * mode (lib/domain/research/server/ask.ts). Returns the run at once; the
 * work continues after the response. Poll GET /runs/[id] for progress.
 */

import { after } from "next/server";
import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { runAsk, startAsk } from "@/lib/domain/research/server/ask";

const body = z.object({
  question: z.string().min(8).max(1_000),
  scope: z.string().max(60).optional(),
  parentId: z.string().uuid().nullable().optional(),
});

export const maxDuration = 300;

export const POST = readerRoute("/api/reader/research/ask", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  const run = await startAsk({ ownerId, question: input.question, scopeId: input.scope, parentId: input.parentId });
  after(() => runAsk(run.id));
  return run;
});
