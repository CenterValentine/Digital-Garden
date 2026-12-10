/**
 * DOAJ adapter — articles in the Directory of Open Access Journals, a vetted
 * list of OA journals (RESEARCH-READER-PLAN.md §5.2). Its articles are in
 * OpenAlex too, so it is off by default; turned on, it narrows results to
 * journals that passed DOAJ's review.
 *
 * API v4: https://doaj.org/api/v4/docs. The query is an Elasticsearch query
 * string in the PATH, so query-syntax characters in the user's text are
 * neutralized first.
 */

import { hostOf, isoDateOf, plainText, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkCopy, WorkIdentifiers } from "../types";

const BASE = "https://doaj.org/api/search/articles";
const PAGE_SIZE = 25;

export interface DoajArticle {
  id: string;
  bibjson?: {
    title?: string;
    abstract?: string;
    year?: string;
    month?: string;
    start_page?: string;
    end_page?: string;
    author?: Array<{ name?: string; orcid_id?: string }>;
    identifier?: Array<{ id?: string; type?: string }>;
    link?: Array<{ type?: string; url?: string; content_type?: string }>;
    subject?: Array<{ term?: string }>;
    journal?: { title?: string; volume?: string; number?: string; publisher?: string; issns?: string[] };
  };
}

interface DoajSearch {
  total?: number;
  page?: number;
  results?: DoajArticle[];
}

/** Elasticsearch query-string operators in user text would error or change meaning. */
export function doajText(text: string): string {
  return text.replace(/[+\-=&|><!(){}[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();
}

export function candidateFromDoaj(article: DoajArticle, rank?: number): WorkCandidate | null {
  const bib = article.bibjson;
  if (!bib?.title) return null;
  const identifiers: WorkIdentifiers = {};
  for (const id of bib.identifier ?? []) if (id.type?.toLowerCase() === "doi") addIdentifier(identifiers, "doi", id.id);
  const copies: WorkCopy[] = [];
  for (const link of bib.link ?? []) {
    if (link.type !== "fulltext" || !link.url) continue;
    const pdf = /\.pdf($|\?)|\/pdf\b|pdf=render/i.test(link.url) || link.content_type?.toLowerCase() === "pdf";
    copies.push({
      url: link.url,
      format: pdf ? "pdf" : "html",
      version: "published",
      // DOAJ vets the journal's licence, but per-article licences aren't in the record.
      license: null,
      host: bib.journal?.publisher ?? hostOf(link.url),
      source: "doaj",
      storable: false,
    });
  }
  const pages = [bib.start_page, bib.end_page].filter(Boolean).join("–");
  const month = Number(bib.month);
  const doi = identifiers.doi?.[0];
  return {
    source: "doaj",
    rank,
    identifiers,
    type: "article",
    title: plainText(bib.title) ?? bib.title,
    authors: (bib.author ?? [])
      .filter((author) => author.name)
      .map((author) => ({
        name: author.name!.trim(),
        ...(author.orcid_id ? { orcid: author.orcid_id.replace(/^https?:\/\/orcid\.org\//, "") } : {}),
      })),
    year: yearOf(bib.year),
    venue: bib.journal?.title ?? null,
    abstract: plainText(bib.abstract),
    copies,
    landingUrl: doi ? `https://doi.org/${doi}` : copies[0]?.url ?? `https://doaj.org/article/${article.id}`,
    face: {
      volume: bib.journal?.volume,
      issue: bib.journal?.number,
      pages: pages || undefined,
      publisher: bib.journal?.publisher,
      issn: bib.journal?.issns,
      published: bib.year ? isoDateOf(month >= 1 && month <= 12 ? `${bib.year}-${String(month).padStart(2, "0")}` : bib.year) : undefined,
      fields: (bib.subject ?? []).map((subject) => subject.term).filter(Boolean).slice(0, 20),
    },
  };
}

export const doajAdapter: ResearchAdapter = {
  info: researchSource("doaj")!,

  async search(input, ctx, cursor) {
    const text = doajText(input.text);
    if (!text) return { candidates: [], total: 0, next: null };
    const page = Math.max(1, Number(cursor ?? 1) || 1);
    const result = await ctx.fetchJson<DoajSearch>(`${BASE}/${encodeURIComponent(text)}${query({ page, pageSize: PAGE_SIZE })}`);
    const articles = result?.results ?? [];
    return {
      candidates: articles
        .map((article, index) => candidateFromDoaj(article, (page - 1) * PAGE_SIZE + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: result?.total ?? null,
      next: articles.length === PAGE_SIZE && page * PAGE_SIZE < (result?.total ?? 0) ? String(page + 1) : null,
    };
  },
};
