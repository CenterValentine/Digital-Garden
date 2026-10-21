/**
 * Ask mode, the pure half (RESEARCH-READER-PLAN.md §8): prompts, and the
 * judges that turn model output into something the app can trust.
 *
 * The loop (server/ask.ts): plan searches → search the scope → read the best
 * sources → write a short cited report. The model proposes queries and
 * prose; code decides: queries are clamped, citations must name a source
 * that was actually read, and every kept citation becomes a link to a saved
 * Work node — a report whose references are real items in the tree.
 */

export const ASK_PLAN_PROMPT = [
  "You plan literature searches for a research question.",
  'Answer with ONLY JSON: {"queries": string[]} — 2 to 4 search queries for scholarly indexes.',
  "Each query is 2–8 key words (no boolean syntax, no quotes, no years unless the question asks for a period).",
  "Cover different angles: the core terms, a synonym phrasing, and the main outcome or mechanism.",
].join("\n");

export const ASK_WRITE_PROMPT = [
  "You write a short, careful research brief that answers the user's question from the numbered sources below.",
  "Rules:",
  "- Use ONLY the sources. Cite every claim with its source number in square brackets, e.g. [2] or [1][4].",
  "- If the sources disagree, say so. If they don't answer the question, say what they do and don't establish.",
  "- Note study types and limits when the sources give them (randomized trial, review, preprint, small sample).",
  "- Markdown: a one-paragraph answer first, then 2–4 short sections with headings. 350–800 words.",
  "- Do NOT write a reference list; it is added for you.",
].join("\n");

/** The model's plan → 1–4 clean queries (the question itself when the plan is unusable). */
export function parseAskPlan(raw: string, question: string): string[] {
  let queries: unknown[] = [];
  try {
    const parsed = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as { queries?: unknown };
    queries = Array.isArray(parsed.queries) ? parsed.queries : [];
  } catch {
    queries = [];
  }
  const clean = [
    ...new Set(
      queries
        .filter((query): query is string => typeof query === "string")
        .map((query) => query.replace(/["()]/g, " ").replace(/\b(AND|OR|NOT)\b/g, " ").replace(/\s+/g, " ").trim().slice(0, 120))
        .filter((query) => query.split(" ").length >= 2)
    ),
  ].slice(0, 4);
  return clean.length ? clean : [question.replace(/\?+$/, "").trim().slice(0, 200)];
}

export interface AskSource {
  n: number;
  key: string;
  title: string;
  /** The saved node the citation links to (filled once saved). */
  contentId?: string;
  byline: string;
}

/**
 * Rewrite `[n]` citations as links to the saved Works, keep only numbers
 * that name a real source, and append the reference list. Returns the
 * markdown and the sources actually cited.
 */
export function finalizeAskReport(markdown: string, sources: AskSource[]): { markdown: string; cited: AskSource[] } {
  const byNumber = new Map(sources.map((source) => [source.n, source]));
  const cited = new Map<number, AskSource>();
  const body = markdown
    // A reference list the model wrote anyway goes; ours replaces it.
    .replace(/\n#{1,6}\s*(references|sources|bibliography)\b[\s\S]*$/i, "")
    .replace(/\[(\d{1,2})\]/g, (match, digits: string) => {
      const source = byNumber.get(Number(digits));
      if (!source) return "";
      cited.set(source.n, source);
      return source.contentId ? `[[${source.title.replace(/[[\]|]/g, " ")}|${source.n}]]{#${source.contentId}}` : `[${source.n}]`;
    })
    .trim();
  const list = [...cited.values()].sort((a, b) => a.n - b.n);
  const references = list.length
    ? `\n\n## Sources\n\n${list
        .map((source) => `${source.n}. ${source.contentId ? `[[${source.title.replace(/[[\]|]/g, " ")}]]{#${source.contentId}}` : source.title}${source.byline ? ` — ${source.byline}` : ""}`)
        .join("\n")}`
    : "\n\n_No source was cited — the brief above is not grounded in the literature found._";
  return { markdown: `${body}${references}\n`, cited: list };
}

const QUESTION_START = /^(what|how|why|does|do|is|are|can|could|should|which|when|where|who|will|would|has|have|did)\b/i;

/** Text in the Research box that reads as a question (offer Ask, not just Find). */
export function looksLikeQuestion(text: string): boolean {
  const value = text.trim();
  if (value.length < 12 || /:\S/.test(value)) return false;
  return value.endsWith("?") || (QUESTION_START.test(value) && value.split(/\s+/).length >= 4);
}
