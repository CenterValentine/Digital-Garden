/**
 * The key behind Scribe's included levels (owner, 2026-12-30): Quick and
 * Standard run on Thinketh's own DeepSeek account, not the user's. Server
 * only — this reads the environment.
 *
 *   SCRIBE_DEEPSEEK_API_KEY   the key (required)
 *   SCRIBE_QUICK_MODEL        optional, default deepseek-flash
 *   SCRIBE_STANDARD_MODEL     optional, default deepseek-v4-pro
 *   SCRIBE_DEEPSEEK_BASE_URL  optional, for a proxy or a local stand-in
 *
 * The key is never passed around as the route's `apiKey`: that value reaches
 * tools, which would hand it to other vendors.
 */

import { isIncludedScribeRung, SCRIBE_INCLUDED_MODELS } from "./rungs";

const MODEL_ENV = { quick: "SCRIBE_QUICK_MODEL", standard: "SCRIBE_STANDARD_MODEL" } as const;

export interface ScribeIncludedTurn {
  modelId: string;
  /** Absent when the server has no key set. */
  apiKey?: string;
  baseURL?: string;
}

/** Null for Deep, or anything that isn't an included level. */
export function scribeIncludedModel(
  rung: unknown,
  env: Record<string, string | undefined> = process.env,
): ScribeIncludedTurn | null {
  if (!isIncludedScribeRung(rung)) return null;
  return {
    modelId: env[MODEL_ENV[rung]]?.trim() || SCRIBE_INCLUDED_MODELS[rung],
    apiKey: env.SCRIBE_DEEPSEEK_API_KEY?.trim() || undefined,
    baseURL: env.SCRIBE_DEEPSEEK_BASE_URL?.trim() || undefined,
  };
}

export async function scribeIncludedLanguageModel(turn: ScribeIncludedTurn) {
  // Without a key the library would quietly read DEEPSEEK_API_KEY instead.
  if (!turn.apiKey) throw new Error("SCRIBE_DEEPSEEK_API_KEY is not set");
  const { createDeepSeek } = await import("@ai-sdk/deepseek");
  const provider = createDeepSeek({ apiKey: turn.apiKey, ...(turn.baseURL && { baseURL: turn.baseURL }) });
  return provider(turn.modelId);
}
