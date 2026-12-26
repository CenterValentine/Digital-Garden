/**
 * Screening, the pure half (RESEARCH-READER-PLAN.md §8): include / exclude /
 * maybe for each result against the user's criteria, with a one-line reason
 * — the first pass of a systematic review, done as proposals the user reads,
 * never as a filter that silently hides papers.
 */

export type ScreenVerdict = "include" | "exclude" | "maybe";

export const SCREEN_PROMPT = [
  "You screen search results against a researcher's inclusion criteria, from each item's title and abstract only.",
  'Answer with ONLY JSON: {"verdicts": [{"n": number, "verdict": "include" | "exclude" | "maybe", "reason": string}]} — one per item.',
  "include = clearly meets the criteria; exclude = clearly fails one; maybe = can't tell from the title/abstract.",
  "reason: under 15 words, naming the criterion that decided it.",
].join("\n");

export interface ScreenItem {
  key: string;
  title: string;
  abstract?: string | null;
  year?: number | null;
  type?: string;
  venue?: string | null;
}

export function screenItemsText(items: ScreenItem[]): string {
  return items
    .map((item, index) => `${index + 1}. ${item.title}${item.year ? ` (${item.year})` : ""}${item.type ? ` [${item.type}]` : ""}${item.venue ? ` — ${item.venue}` : ""}\n${(item.abstract ?? "(no abstract)").slice(0, 1200)}`)
    .join("\n\n");
}

/** The model's answer → verdicts keyed by Work key; unknown numbers and verdicts are dropped, missing ones are "maybe". */
export function judgeScreenAnswer(raw: string, items: ScreenItem[]): Record<string, { verdict: ScreenVerdict; reason: string }> {
  const out: Record<string, { verdict: ScreenVerdict; reason: string }> = {};
  let verdicts: unknown[] = [];
  try {
    const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as { verdicts?: unknown };
    verdicts = Array.isArray(parsed.verdicts) ? parsed.verdicts : [];
  } catch {
    verdicts = [];
  }
  for (const entry of verdicts) {
    const { n, verdict, reason } = (entry ?? {}) as { n?: unknown; verdict?: unknown; reason?: unknown };
    const item = typeof n === "number" ? items[n - 1] : undefined;
    if (!item || (verdict !== "include" && verdict !== "exclude" && verdict !== "maybe")) continue;
    out[item.key] = { verdict, reason: typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().slice(0, 160) : "" };
  }
  for (const item of items) out[item.key] ??= { verdict: "maybe", reason: "Not judged — check it yourself." };
  return out;
}
