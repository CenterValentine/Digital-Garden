/**
 * arXiv adapter — the preprint server's own API (RESEARCH-READER-PLAN.md
 * §5.1, CS & ML and Preprints). Answers in Atom XML, read through
 * `ctx.fetchText` and parsed with fast-xml-parser (already a dependency).
 *
 * API: https://info.arxiv.org/help/api/user-manual.html — one request every
 * three seconds (catalog `rateLimit`). The Atom feed carries no licence, so
 * copies are read on demand, never stored; arXiv's HTML rendering is the
 * reflowed reading path (server/fulltext.ts).
 */

import { XMLParser } from "fast-xml-parser";
import { isoDateOf, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier, normalizeArxiv, normalizeDoi } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://export.arxiv.org/api/query";
const PAGE_SIZE = 25;

interface AtomLink {
  href?: string;
  rel?: string;
  type?: string;
  title?: string;
}

export interface ArxivEntry {
  id?: string;
  title?: string;
  summary?: string;
  published?: string;
  updated?: string;
  author?: Array<{ name?: string }>;
  link?: AtomLink[];
  category?: Array<{ term?: string }>;
  doi?: string;
  journal_ref?: string;
  comment?: string;
}

interface ArxivFeed {
  feed?: { entry?: ArxivEntry[]; totalResults?: string };
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  removeNSPrefix: true,
  // Titles like "1984" must stay strings.
  parseTagValue: false,
  isArray: (name) => name === "entry" || name === "author" || name === "link" || name === "category",
});

export function parseArxivFeed(xml: string): { entries: ArxivEntry[]; total: number | null } {
  const feed = (parser.parse(xml) as ArxivFeed).feed;
  const total = Number(feed?.totalResults);
  // An error answer is a single entry titled "Error" with no arXiv id.
  const entries = (feed?.entry ?? []).filter((entry) => entry.id && /arxiv\.org\/abs\//.test(entry.id));
  return { entries, total: Number.isFinite(total) ? total : null };
}

const squash = (value: string | undefined) => value?.replace(/\s+/g, " ").trim() || undefined;

/** arXiv search syntax: every word (or "quoted phrase") in all fields, AND-ed. */
export function arxivSearchQuery(input: ResearchQuery): string {
  const terms = (input.text.match(/"[^"]+"|[^\s"]+/g) ?? [])
    .filter((term) => !/^(AND|OR|NOT|ANDNOT)$/.test(term))
    .map((term) => `all:${term.startsWith('"') ? term : term.replace(/[():]/g, "")}`)
    .filter((term) => term !== "all:");
  if (input.author) terms.push(`au:"${input.author.replace(/"/g, "")}"`);
  if (input.yearFrom || input.yearTo) {
    terms.push(`submittedDate:[${input.yearFrom ?? 1991}01010000 TO ${input.yearTo ?? 2999}12312359]`);
  }
  return terms.join(" AND ");
}

export function candidateFromArxiv(entry: ArxivEntry, rank?: number): WorkCandidate | null {
  const id = normalizeArxiv(entry.id ?? "");
  if (!id) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "arxiv", id);
  const version = entry.id?.match(/v(\d+)$/)?.[1];
  const publishedAs = entry.doi ? normalizeDoi(entry.doi) : null;
  return {
    source: "arxiv",
    rank,
    identifiers,
    type: "preprint",
    title: squash(entry.title),
    authors: (entry.author ?? []).map((author) => ({ name: squash(author.name) ?? "" })).filter((author) => author.name),
    year: yearOf(entry.published),
    venue: "arXiv",
    abstract: squash(entry.summary) ?? null,
    copies: [{ url: `https://arxiv.org/pdf/${id}`, format: "pdf", version: "submitted", license: null, host: "arXiv", source: "arxiv", storable: false }],
    landingUrl: `https://arxiv.org/abs/${id}`,
    face: {
      server: "arXiv",
      version: version ? `v${version}` : undefined,
      published: isoDateOf(entry.published),
      fields: (entry.category ?? []).map((category) => category.term).filter(Boolean),
      ...(publishedAs ? { publishedAs } : {}),
    },
  };
}

const SORT: Record<string, { sortBy: string; sortOrder: string }> = {
  relevance: { sortBy: "relevance", sortOrder: "descending" },
  recent: { sortBy: "submittedDate", sortOrder: "descending" },
  // arXiv has no citation counts; relevance is the honest fallback.
  cited: { sortBy: "relevance", sortOrder: "descending" },
};

export const arxivAdapter: ResearchAdapter = {
  info: researchSource("arxiv")!,

  async search(input, ctx, cursor) {
    const searchQuery = arxivSearchQuery(input);
    if (!searchQuery) return { candidates: [], total: 0, next: null };
    const start = Math.max(0, Number(cursor ?? 0) || 0);
    const xml = await ctx.fetchText(
      `${BASE}${query({ search_query: searchQuery, start, max_results: PAGE_SIZE, ...SORT[input.sort ?? "relevance"] })}`
    );
    if (!xml) return { candidates: [], total: 0, next: null };
    const { entries, total } = parseArxivFeed(xml);
    const next = start + PAGE_SIZE;
    return {
      candidates: entries
        .map((entry, index) => candidateFromArxiv(entry, start + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total,
      next: entries.length === PAGE_SIZE && (total === null || next < total) ? String(next) : null,
    };
  },

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "arxiv") return null;
    const xml = await ctx.fetchText(`${BASE}${query({ id_list: identifier.value, max_results: 1 })}`);
    if (!xml) return null;
    const [entry] = parseArxivFeed(xml).entries;
    return entry ? candidateFromArxiv(entry) : null;
  },
};
