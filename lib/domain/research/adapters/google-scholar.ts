/**
 * Google Scholar via SerpAPI — the paid-source probe (RESEARCH-READER-PLAN.md
 * §5.1, V1.0 "exercise the cost gate"). Google Scholar has no API; SerpAPI
 * scrapes it as a paid service. `keyPolicy: "user"`: it runs only on the
 * user's own SerpAPI key, and only when they turn it on for a search
 * (`defaultOn: false`, the source strip shows the cost note).
 *
 * API: https://serpapi.com/google-scholar-api — `engine=google_scholar`,
 * `q`, `as_ylo` / `as_yhi`, `start` (offset), `num` (≤ 20).
 *
 * Results carry no DOI field: one is lifted from the result's link when the
 * publisher URL contains it (identifiersFromUrl), so most published papers
 * still merge with the open indexes; the rest stay link-keyed Works.
 */

import { query, yearOf, type ResearchAdapter } from "../adapter";
import { identifiersFromUrl, addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkCopy, WorkIdentifiers, WorkType } from "../types";

const BASE = "https://serpapi.com/search.json";
const PAGE_SIZE = 20;

export interface ScholarResult {
  result_id?: string;
  title?: string;
  link?: string;
  snippet?: string;
  type?: string;
  publication_info?: { summary?: string; authors?: Array<{ name?: string }> };
  resources?: Array<{ title?: string; file_format?: string; link?: string }>;
  inline_links?: { cited_by?: { total?: number } };
}

interface ScholarPage {
  organic_results?: ScholarResult[];
  search_information?: { total_results?: number };
  error?: string;
}

/** "A Author, B Author - Journal of X, 2015 - publisher.com" → authors / venue / year. */
export function parseScholarSummary(summary: string | undefined): { authors: string[]; venue: string | null; year: number | null } {
  const parts = (summary ?? "").split(/\s+-\s+/);
  const authors = (parts[0] ?? "")
    .split(",")
    .map((name) => name.replace(/…$/, "").trim())
    .filter((name) => name && !/^\d{4}$/.test(name));
  const middle = parts.length >= 3 ? parts[1] : parts[1] ?? "";
  const year = yearOf(middle.match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1] ?? null);
  const venue = middle.replace(/,?\s*\b(1[5-9]\d{2}|20\d{2})\b\s*$/, "").replace(/…$/, "").trim() || null;
  return { authors, venue: venue && !/^\d{4}$/.test(venue) ? venue : null, year };
}

const TYPES: Record<string, WorkType> = { "[BOOK]": "book", "[B]": "book", "[CITATION]": "other", "[PDF]": "article", "[HTML]": "article" };

export function candidateFromScholar(result: ScholarResult, rank?: number): WorkCandidate | null {
  if (!result.title) return null;
  const identifiers: WorkIdentifiers = {};
  for (const id of result.link ? identifiersFromUrl(result.link) : []) addIdentifier(identifiers, id.scheme, id.value);
  if (!Object.keys(identifiers).length) return null;
  const { authors, venue, year } = parseScholarSummary(result.publication_info?.summary);
  const copies: WorkCopy[] = (result.resources ?? [])
    .filter((resource) => resource.link && resource.file_format?.toUpperCase() === "PDF")
    .map((resource) => ({
      url: resource.link!,
      format: "pdf" as const,
      license: null,
      host: resource.title ?? "PDF",
      source: "google-scholar",
      storable: false,
    }));
  const preprint = /arxiv|biorxiv|medrxiv|ssrn|preprint/i.test(`${venue ?? ""} ${result.link ?? ""}`);
  return {
    source: "google-scholar",
    rank,
    identifiers,
    type: preprint ? "preprint" : TYPES[result.type ?? ""] ?? "article",
    title: result.title.replace(/^\[[A-Z]+\]\s*/, "").trim(),
    authors: (result.publication_info?.authors?.map((author) => author.name ?? "").filter(Boolean) ?? authors).map((name) => ({ name })),
    year,
    venue,
    abstract: null,
    copies,
    citedByCount: result.inline_links?.cited_by?.total ?? null,
    landingUrl: result.link ?? null,
  };
}

export function scholarParams(input: ResearchQuery): Record<string, string | number | undefined> {
  const words = [input.text.trim(), input.author ? `author:"${input.author.replace(/"/g, "")}"` : ""].filter(Boolean).join(" ");
  return {
    engine: "google_scholar",
    q: words,
    as_ylo: input.yearFrom,
    as_yhi: input.yearTo,
    // Scholar's own "sort by date" only covers the last year; relevance otherwise.
    scisbd: input.sort === "recent" ? 1 : undefined,
    num: PAGE_SIZE,
  };
}

export const googleScholarAdapter: ResearchAdapter = {
  info: researchSource("google-scholar")!,

  async search(input, ctx, cursor) {
    const key = ctx.credential("google-scholar");
    // The service gates this source on the user's key; never call without one.
    if (!key) return { candidates: [], total: 0, next: null };
    const start = Math.max(0, Number(cursor ?? 0) || 0);
    const page = await ctx.fetchJson<ScholarPage>(`${BASE}${query({ ...scholarParams(input), start, api_key: key })}`);
    if (page?.error) throw new Error(`SerpAPI: ${page.error}`);
    const results = page?.organic_results ?? [];
    const next = start + PAGE_SIZE;
    return {
      candidates: results
        .map((result, index) => candidateFromScholar(result, start + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: page?.search_information?.total_results ?? null,
      next: results.length === PAGE_SIZE && next < 1_000 ? String(next) : null,
    };
  },
};
