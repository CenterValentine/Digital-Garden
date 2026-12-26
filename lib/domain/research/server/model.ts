/**
 * One model call through the user's feature route (Settings → AI → Feature
 * routing) with the route's own fallback chain — the pattern of
 * auto-title. Research features never pick a model themselves.
 */

import "server-only";
import { generateText } from "ai";
import { executeWithFallback, resolveFeatureRoute } from "@/lib/domain/ai/features";
import { resolveChatModelFromConnection } from "@/lib/domain/ai/providers/registry";
import { ResearchError } from "./service";

const LABELS: Record<string, string> = {
  "research-ask": "Research Ask Mode",
  "research-screen": "Research Screening",
  "research-query": "Research Search Assistant",
};

export async function researchModelText(input: {
  ownerId: string;
  featureId: "research-ask" | "research-screen" | "research-query";
  system: string;
  prompt: string;
  maxOutputTokens: number;
}): Promise<string> {
  const routes = await resolveFeatureRoute(input.ownerId, input.featureId);
  if (!routes.length) {
    throw new ResearchError(`Choose a model for “${LABELS[input.featureId]}” in Settings → AI → Feature routing`, 409);
  }
  return executeWithFallback({
    featureId: input.featureId,
    routes,
    attempt: async ({ route }) => {
      const model = await resolveChatModelFromConnection(route.connection, route.modelId);
      const { text } = await generateText({
        model,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.prompt },
        ],
        maxOutputTokens: input.maxOutputTokens,
      });
      return text;
    },
  });
}
