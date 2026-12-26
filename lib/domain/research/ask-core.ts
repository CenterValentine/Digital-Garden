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

/** The four stages an Ask run moves through, for the progress bar. */
export const ASK_STAGES = ["Plan", "Search", "Read", "Write"] as const;

export interface AskStage {
  /** The stage in flight: -1 not started, 0–3 a stage in ASK_STAGES, 4 finished. */
  index: number;
  /** How far through that stage (0..1) when the server says; null = working, no measure. */
  fraction: number | null;
  /** One line for the card: "Searching 2 of 4 — the query". */
  caption: string;
}

/**
 * Where a run is, read from the labels the server writes as it goes
 * ("Planning searches", "Searching (2/4)", "Reading 8 sources", "Writing the
 * brief", "Saving the brief and its sources", "Done"). Only the LAST entry
 * matters; unknown labels read as "not started" with the label as caption, so a
 * renamed server step degrades to text instead of breaking the bar.
 */
export function askStage(progress: ReadonlyArray<{ label: string; detail?: string }>): AskStage {
  const last = progress[progress.length - 1];
  if (!last) return { index: -1, fraction: null, caption: "Starting" };
  const tail = last.detail ? ` — ${last.detail}` : "";
  const search = last.label.match(/^Searching \((\d+)\/(\d+)\)/i);
  if (search) {
    const done = Number(search[1]);
    const total = Math.max(Number(search[2]), 1);
    return { index: 1, fraction: Math.min(done / total, 1), caption: `Searching ${done} of ${total}${tail}` };
  }
  if (/^planning/i.test(last.label)) return { index: 0, fraction: null, caption: "Planning the searches" };
  if (/^reading/i.test(last.label)) return { index: 2, fraction: null, caption: `${last.label}${tail}` };
  if (/^(writing|saving)/i.test(last.label)) return { index: 3, fraction: null, caption: last.label };
  if (/^done/i.test(last.label)) return { index: 4, fraction: 1, caption: "Done" };
  return { index: -1, fraction: null, caption: `${last.label}${tail}` };
}

/** "34 s", "2 min 5 s" — how long a run took. */
export function formatRunDuration(ms: number): string {
  const seconds = Math.max(Math.round(ms / 1000), 0);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

/** How much Ask history the card list keeps: bounded so the list can't grow forever. */
export const ASK_HISTORY_LIMIT = 30;
export const ASK_HISTORY_DAYS = 7;
/** Earlier runs are revealed this many at a time. */
export const ASK_HISTORY_PAGE = 5;

const isActiveStatus = (status: string) => status === "queued" || status === "running";

/**
 * How the card list groups runs (newest first in, as the server sends them):
 * runs in flight always get a full card; the newest FINISHED run gets one too;
 * every older finished run collapses into one summary row. Dismissed ids are
 * left out.
 */
export function splitAskRuns<T extends { id: string; status: string }>(
  runs: readonly T[],
  hidden: readonly string[]
): { active: T[]; latest: T | null; earlier: T[] } {
  const shown = runs.filter((run) => !hidden.includes(run.id));
  const finished = shown.filter((run) => !isActiveStatus(run.status));
  return { active: shown.filter((run) => isActiveStatus(run.status)), latest: finished[0] ?? null, earlier: finished.slice(1) };
}

/** "1 earlier brief", "3 earlier briefs", or "2 earlier runs" when some didn't produce one. */
export function earlierRunsLabel(runs: ReadonlyArray<{ status: string }>): string {
  const noun = runs.every((run) => run.status === "done") ? "brief" : "run";
  return `${runs.length} earlier ${noun}${runs.length === 1 ? "" : "s"}`;
}
