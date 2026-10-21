/**
 * Plain English → a Research query (RESEARCH-READER-PLAN.md §8): "recent
 * randomized trials on statin side effects in older adults" becomes a scope
 * and the box's own fielded query. Pure and client-safe: the prompt, and the
 * judge that keeps only what the box understands.
 *
 * The model proposes; this module decides. Its answer is JSON; the scope must
 * be a searchable scope id, the query is re-parsed by the box's grammar and
 * re-serialized (unknown tokens become plain words), and anything else is
 * dropped. A bad answer can't smuggle more than search words into the box.
 */

import { applyFields, parseFieldedQuery } from "./query-syntax";
import { RESEARCH_SCOPES } from "./scopes";

const SEARCHABLE = RESEARCH_SCOPES.filter((scope) => scope.status === "available" && !scope.local);

export const PLAIN_QUERY_SYSTEM_PROMPT = [
  "You turn a researcher's plain-English request into a search for a scholarly search box.",
  "Answer with ONLY a JSON object: {\"scope\": string, \"query\": string, \"note\": string}.",
  `scope is one of: ${SEARCHABLE.map((scope) => `${scope.id} (${scope.label})`).join(", ")}.`,
  "query is 2–8 key search words (synonyms joined with OR are fine) plus any of these tokens when the request implies them:",
  '  author:surname · venue:"journal name" · after:YYYY · before:YYYY · year:YYYY-YYYY · type:article|preprint|review|book|trial|dataset|thesis · oa:yes · cites>=N · sort:recent|cited',
  "Use type:trial only for registered clinical trials, type:review only for peer reviews. \"Recent\" means after: about five years before this year and sort:recent.",
  "note is one short sentence telling the user what you chose.",
  "No markdown, no code fences, nothing outside the JSON.",
].join("\n");

export interface PlainQueryResult {
  scope: string;
  query: string;
  note: string;
}

/** Judge the model's answer: a searchable scope, the box's grammar, a short note. Null when unusable. */
export function judgePlainQueryAnswer(raw: string, fallbackScope = "scholarly"): PlainQueryResult | null {
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  let answer: { scope?: unknown; query?: unknown; note?: unknown };
  try {
    answer = JSON.parse(json) as typeof answer;
  } catch {
    return null;
  }
  const scope = typeof answer.scope === "string" && SEARCHABLE.some((option) => option.id === answer.scope) ? answer.scope : fallbackScope;
  const query = typeof answer.query === "string" ? answer.query.replace(/\s+/g, " ").trim().slice(0, 400) : "";
  const parsed = parseFieldedQuery(query);
  if (!parsed.text && !parsed.fields.author) return null;
  // Re-serialize through the grammar: tokens in canonical form, everything else plain words.
  const canonical = applyFields(parsed.text, parsed.fields);
  const note = typeof answer.note === "string" ? answer.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return { scope, query: canonical, note };
}
