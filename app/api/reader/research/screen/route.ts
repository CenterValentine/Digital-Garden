/**
 * POST /api/reader/research/screen { criteria, items[] } → { verdicts }
 *
 * Screening (RESEARCH-READER-PLAN.md §8): include / exclude / maybe for each
 * result against the user's criteria, from titles and abstracts, through
 * the "research-screen" feature route. Proposals the user reads — the
 * client marks cards, it never deletes or hides anything on its own.
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { judgeScreenAnswer, SCREEN_PROMPT, screenItemsText } from "@/lib/domain/research/screen-core";
import { researchModelText } from "@/lib/domain/research/server/model";

const item = z.object({
  key: z.string().max(600),
  title: z.string().max(1_000),
  abstract: z.string().max(5_000).nullable().optional(),
  year: z.number().int().nullable().optional(),
  type: z.string().max(40).optional(),
  venue: z.string().max(500).nullable().optional(),
});

const body = z.object({ criteria: z.string().min(5).max(2_000), items: z.array(item).min(1).max(40) });

export const maxDuration = 120;

export const POST = readerRoute("/api/reader/research/screen", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  const answer = await researchModelText({
    ownerId,
    featureId: "research-screen",
    system: SCREEN_PROMPT,
    prompt: `Inclusion criteria: ${input.criteria}\n\nItems:\n\n${screenItemsText(input.items)}`,
    maxOutputTokens: 120 + input.items.length * 60,
  });
  return { verdicts: judgeScreenAnswer(answer, input.items) };
});
