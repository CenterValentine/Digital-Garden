/**
 * The key behind Scribe's included levels (owner, 2026-12-30): Quick and
 * Standard run on Thinketh's own DeepSeek account, not the user's. Server
 * only — this reads the environment.
 *
 *   SCRIBE_MAIN_API_KEY       the key (required)
 *   SCRIBE_QUICK_MODEL        optional, default deepseek-flash
 *   SCRIBE_STANDARD_MODEL     optional, default deepseek-v4-pro
 *   SCRIBE_MAIN_BASE_URL      optional, for a proxy or a local stand-in
 *
 * The key is never passed around as the route's `apiKey`: that value reaches
 * tools, which would hand it to other vendors.
 */

import type { SummaryWriter } from "@/lib/domain/ai-context/context-refresh";
import { isIncludedScribeRung, SCRIBE_INCLUDED_MODELS } from "./rungs";

/** Folder-summary calls one person can put on Thinketh's key in a day. */
export const SCRIBE_SUMMARY_CALLS_PER_DAY = 200;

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
    apiKey: env.SCRIBE_MAIN_API_KEY?.trim() || undefined,
    baseURL: env.SCRIBE_MAIN_BASE_URL?.trim() || undefined,
  };
}

export async function scribeIncludedLanguageModel(turn: ScribeIncludedTurn) {
  // Without a key the library would quietly read DEEPSEEK_API_KEY instead.
  if (!turn.apiKey) throw new Error("SCRIBE_MAIN_API_KEY is not set");
  const { createDeepSeek } = await import("@ai-sdk/deepseek");
  const provider = createDeepSeek({ apiKey: turn.apiKey, ...(turn.baseURL && { baseURL: turn.baseURL }) });
  return provider(turn.modelId);
}

/**
 * Who writes folder summaries and titles during an included turn: the Quick
 * model on Thinketh's key, thinking off. Undefined without a key, and callers
 * must then do without rather than fall back to the user's connection.
 */
export async function scribeSummaryWriter(
  env: Record<string, string | undefined> = process.env,
): Promise<SummaryWriter | undefined> {
  const turn = scribeIncludedModel("quick", env);
  if (!turn?.apiKey) return undefined;
  const { wrapLanguageModel, defaultSettingsMiddleware } = await import("ai");
  return {
    model: wrapLanguageModel({
      model: await scribeIncludedLanguageModel(turn),
      middleware: defaultSettingsMiddleware({
        settings: { providerOptions: { deepseek: { thinking: { type: "disabled" } } } },
      }),
    }),
    modelId: turn.modelId,
    dailyCallCeiling: SCRIBE_SUMMARY_CALLS_PER_DAY,
  };
}
