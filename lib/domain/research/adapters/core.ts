/**
 * CORE adapter — open-access full texts harvested from thousands of
 * institutional and subject repositories (RESEARCH-READER-PLAN.md §5.2): the
 * green OA copies (accepted manuscripts in a university repository) that
 * publisher-centred indexes miss.
 *
 * API v3: https://api.core.ac.uk/docs/v3. Works without a key at a low shared
 * rate (note the trailing slash on `/search/works/` — without it the API
 * answers 301); a free key (`CORE_API_KEY`, or the user's own) raises it.
 * Off by default (`defaultOn: false`): the user turns it on per search.
 */

import { displayName, isoDateOf, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkCopy, WorkIdentifiers, WorkType } from "../types";

const BASE = "https://api.core.ac.uk/v3";
const PAGE_SIZE = 25;

export interface CoreWork {
  id: number | string;
  title?: string;
  authors?: Array<{ name?: string }>;
  abstract?: string;
  doi?: string | null;
  arxivId?: string | null;
  pubmedId?: string | null;
  documentType?: string | null;
  downloadUrl?: string | null;
  fieldOfStudy?: string | null;
  publishedDate?: string | null;
  yearPublished?: number | null;
  publisher?: string | null;
  citationCount?: number | null;
  journals?: Array<{ title?: string; identifiers?: string[] }>;
  dataProviders?: Array<{ name?: string }>;
}

interface CoreSearch {
  totalHits?: number;
  results?: CoreWork[];
}

const TYPES: Record<string, WorkType> = {
  "research article": "article",
  article: "article",
  "journal article": "article",
  "conference paper": "article",
  thesis: "thesis",
  preprint: "preprint",
  report: "report",
};

/** CORE's query language: the text, then year bounds. */
export function coreQuery(input: ResearchQuery): string {
  const parts = [input.text.trim() ? `(${input.text.trim()})` : ""];
  if (input.yearFrom) parts.push(`yearPublished>=${input.yearFrom}`);
  if (input.yearTo) parts.push(`yearPublished<=${input.yearTo}`);
  return parts.filter(Boolean).join(" AND ");
}

/** Repository harvests repeat authors in several spellings ("Fahy, J." / "Fahy, J"); keep the first of each. */
export function coreAuthors(authors: CoreWork["authors"]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const author of authors ?? []) {
    if (!author.name) continue;
    const name = displayName(author.name);
    const key = name.toLowerCase().replace(/[^a-z]/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function candidateFromCore(work: CoreWork, rank?: number): WorkCandidate | null {
  if (!work.title) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "core", work.id);
  addIdentifier(identifiers, "doi", work.doi);
  addIdentifier(identifiers, "arxiv", work.arxivId);
  addIdentifier(identifiers, "pmid", work.pubmedId);
  const copies: WorkCopy[] = [];
  if (work.downloadUrl) {
    copies.push({
      url: work.downloadUrl,
      format: "pdf",
      // Repository copies are usually the accepted manuscript; the licence isn't reported.
      version: "accepted",
      license: null,
      host: work.dataProviders?.[0]?.name ?? "CORE",
      source: "core",
      storable: false,
    });
  }
  const published = isoDateOf(work.publishedDate);
  return {
    source: "core",
    rank,
    identifiers,
    type: TYPES[(work.documentType ?? "").toLowerCase()] ?? "other",
    title: work.title.replace(/\s+/g, " ").trim(),
    authors: coreAuthors(work.authors).map((name) => ({ name })),
    year: yearOf(work.yearPublished ?? published),
    venue: work.journals?.[0]?.title ?? work.publisher ?? null,
    abstract: work.abstract?.replace(/\s+/g, " ").trim() || null,
    copies,
    // CORE reports 0 for "unknown"; let other sources supply counts.
    citedByCount: work.citationCount ? work.citationCount : null,
    landingUrl: `https://core.ac.uk/works/${work.id}`,
    face: {
      publisher: work.publisher ?? undefined,
      published,
      fields: work.fieldOfStudy ? [work.fieldOfStudy] : undefined,
      genre: work.documentType ?? undefined,
    },
  };
}

export const coreAdapter: ResearchAdapter = {
  info: researchSource("core")!,

  async search(input, ctx, cursor) {
    const q = coreQuery(input);
    if (!q) return { candidates: [], total: 0, next: null };
    const offset = Math.max(0, Number(cursor ?? 0) || 0);
    const key = ctx.credential("core");
    const result = await ctx.fetchJson<CoreSearch>(`${BASE}/search/works/${query({ q, limit: PAGE_SIZE, offset })}`, {
      headers: key ? { Authorization: `Bearer ${key}` } : undefined,
    });
    const works = result?.results ?? [];
    const next = offset + PAGE_SIZE;
    return {
      candidates: works
        .map((work, index) => candidateFromCore(work, offset + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: result?.totalHits ?? null,
      next: works.length === PAGE_SIZE && next < (result?.totalHits ?? 0) ? String(next) : null,
    };
  },
};
