/**
 * POST /api/reader/research/plain { text, scope? } → { scope, query, note }
 *
 * Plain English → a Research search through the user's "research-query"
 * feature route (Settings → AI → Feature routing). The model proposes; the
 * pure judge (lib/domain/research/plain-query.ts) keeps only a searchable
 * scope and the box's own grammar.
 */

import { generateText } from "ai";
import { z } from "zod";
import { executeWithFallback, resolveFeatureRoute } from "@/lib/domain/ai/features";
import { resolveChatModelFromConnection } from "@/lib/domain/ai/providers/registry";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { judgePlainQueryAnswer, PLAIN_QUERY_SYSTEM_PROMPT } from "@/lib/domain/research/plain-query";
import { ResearchError } from "@/lib/domain/research/server/service";

const body = z.object({
  text: z.string().min(3).max(1_000),
  scope: z.string().max(60).optional(),
});

export const POST = readerRoute("/api/reader/research/plain", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  const routes = await resolveFeatureRoute(ownerId, "research-query");
  if (!routes.length) {
    throw new ResearchError("Choose a model for “Research Search Assistant” in Settings → AI → Feature routing", 409);
  }
  const answer = await executeWithFallback({
    featureId: "research-query",
    routes,
    attempt: async ({ route }) => {
      const model = await resolveChatModelFromConnection(route.connection, route.modelId);
      const { text } = await generateText({
        model,
        messages: [
          { role: "system", content: `${PLAIN_QUERY_SYSTEM_PROMPT}\nThis year is ${new Date().getFullYear()}.` },
          { role: "user", content: input.text },
        ],
        maxOutputTokens: 300,
      });
      return text;
    },
  });
  const judged = judgePlainQueryAnswer(answer, input.scope);
  if (!judged) throw new ResearchError("Couldn't turn that into a search — try saying it differently, or type words in the box", 422);
  return judged;
});
