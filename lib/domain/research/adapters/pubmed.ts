/**
 * PubMed adapter — NLM's E-utilities (RESEARCH-READER-PLAN.md §5.1,
 * Biomedicine pack). Search is two calls: `esearch` for the ids (PubMed's own
 * relevance, with automatic MeSH mapping), then `esummary` for the records.
 *
 * Abstracts are not in `esummary` (that needs `efetch` XML); Europe PMC and
 * OpenAlex describe the same PMIDs with abstracts, and merging fills them in.
 *
 * API: https://www.ncbi.nlm.nih.gov/books/NBK25497/. NCBI asks callers to send
 * `tool` and a contact `email` (the project's, plan §7.5); an `api_key` raises
 * the limit from 3 to 10 requests a second.
 */

import { isoDateOf, query, yearOf, type AdapterContext, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const PAGE_SIZE = 25;

export interface PubmedSummary {
  uid: string;
  pubdate?: string;
  epubdate?: string;
  source?: string;
  fulljournalname?: string;
  authors?: Array<{ name?: string; authtype?: string }>;
  title?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  issn?: string;
  essn?: string;
  pubtype?: string[];
  articleids?: Array<{ idtype?: string; value?: string }>;
}

interface EsearchResult {
  esearchresult?: { count?: string; idlist?: string[] };
}

interface EsummaryResult {
  result?: { uids?: string[] } & Record<string, PubmedSummary | string[] | undefined>;
}

function etiquette(ctx: AdapterContext): Record<string, string | null> {
  return {
    tool: "DigitalGarden",
    email: ctx.credential("contact-email"),
    api_key: ctx.credential("pubmed"),
  };
}

/** PubMed search syntax: the text, then fielded clauses, AND-ed. */
export function pubmedTerm(input: ResearchQuery): string {
  const parts = [input.text.trim() ? `(${input.text.trim()})` : ""];
  if (input.author) parts.push(`"${input.author.replace(/"/g, "")}"[au]`);
  if (input.venue) parts.push(`"${input.venue.replace(/"/g, "")}"[ta]`);
  if (input.yearFrom || input.yearTo) parts.push(`("${input.yearFrom ?? 1800}"[dp] : "${input.yearTo ?? 3000}"[dp])`);
  if (input.openAccess) parts.push("free full text[sb]");
  return parts.filter(Boolean).join(" AND ");
}

export function candidateFromPubmed(summary: PubmedSummary, rank?: number): WorkCandidate {
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "pmid", summary.uid);
  for (const id of summary.articleids ?? []) {
    if (id.idtype === "doi") addIdentifier(identifiers, "doi", id.value);
    if (id.idtype === "pmc") addIdentifier(identifiers, "pmcid", id.value);
  }
  const published = isoDateOf(summary.pubdate) ?? isoDateOf(summary.epubdate);
  return {
    source: "pubmed",
    rank,
    identifiers,
    type: "article",
    title: summary.title?.replace(/\.$/, "").trim() || undefined,
    authors: (summary.authors ?? [])
      .filter((author) => author.name && (!author.authtype || author.authtype === "Author"))
      .map((author) => ({ name: author.name! })),
    year: yearOf(published),
    venue: summary.fulljournalname ?? summary.source ?? null,
    // PMC-only citation counts undercount badly; leave counts to OpenAlex/S2.
    citedByCount: null,
    landingUrl: `https://pubmed.ncbi.nlm.nih.gov/${summary.uid}/`,
    face: {
      volume: summary.volume,
      issue: summary.issue,
      pages: summary.pages,
      issn: [summary.issn, summary.essn].filter(Boolean),
      published,
      genre: summary.pubtype?.[0],
    },
  };
}

async function summaries(ids: string[], ctx: AdapterContext): Promise<PubmedSummary[]> {
  if (!ids.length) return [];
  const result = await ctx.fetchJson<EsummaryResult>(
    `${BASE}/esummary.fcgi${query({ db: "pubmed", id: ids.join(","), retmode: "json", ...etiquette(ctx) })}`
  );
  const records = result?.result;
  if (!records) return [];
  // Keep esearch's order (relevance), not esummary's.
  return ids
    .map((id) => records[id])
    .filter((record): record is PubmedSummary => !!record && !Array.isArray(record) && typeof record === "object" && "uid" in record);
}

export const pubmedAdapter: ResearchAdapter = {
  info: researchSource("pubmed")!,

  async search(input, ctx, cursor) {
    const start = Math.max(0, Number(cursor ?? 0) || 0);
    const found = await ctx.fetchJson<EsearchResult>(
      `${BASE}/esearch.fcgi${query({
        db: "pubmed",
        term: pubmedTerm(input),
        retmode: "json",
        retmax: PAGE_SIZE,
        retstart: start,
        // PubMed sorts by relevance or date; it has no citation sort.
        sort: input.sort === "recent" ? "pub_date" : "relevance",
        ...etiquette(ctx),
      })}`
    );
    const ids = found?.esearchresult?.idlist ?? [];
    const total = Number(found?.esearchresult?.count ?? 0) || 0;
    const records = await summaries(ids, ctx);
    const next = start + PAGE_SIZE;
    return {
      candidates: records.map((record, index) => candidateFromPubmed(record, start + index)),
      total,
      next: ids.length === PAGE_SIZE && next < Math.min(total, 9_999) ? String(next) : null,
    };
  },

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "pmid") return null;
    const [record] = await summaries([identifier.value], ctx);
    return record ? candidateFromPubmed(record) : null;
  },
};
