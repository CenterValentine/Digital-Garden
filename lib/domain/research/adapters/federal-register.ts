/**
 * Federal Register adapter — rules, proposed rules, notices and presidential
 * documents (RESEARCH-READER-PLAN.md §5.5, Law (US) pack). How regulations
 * change: every CFR amendment is published here first.
 *
 * API: https://www.federalregister.gov/developers/documentation/api/v1 — free,
 * no key. US government work: public domain, so its PDFs may be stored.
 */

import { isoDateOf, plainText, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://www.federalregister.gov/api/v1/documents.json";
const PAGE_SIZE = 20;

export interface FederalRegisterDocument {
  title?: string;
  type?: string;
  abstract?: string | null;
  document_number?: string;
  html_url?: string;
  pdf_url?: string | null;
  publication_date?: string;
  agencies?: Array<{ name?: string; raw_name?: string }>;
  excerpts?: string | null;
}

interface FederalRegisterPage {
  count?: number;
  total_pages?: number;
  results?: FederalRegisterDocument[];
}

export function candidateFromFederalRegister(document: FederalRegisterDocument, rank?: number): WorkCandidate | null {
  if (!document.title || !document.document_number) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "fr", document.document_number);
  const rule = document.type === "Rule" || document.type === "Proposed Rule";
  const agencies = (document.agencies ?? []).map((agency) => agency.name ?? agency.raw_name ?? "").filter(Boolean);
  return {
    source: "federal-register",
    rank,
    identifiers,
    type: rule ? "regulation" : "report",
    title: document.title.trim(),
    authors: agencies.map((name) => ({ name })),
    year: yearOf(document.publication_date),
    venue: `Federal Register · ${document.type ?? "Document"}`,
    abstract: plainText(document.abstract) ?? plainText(document.excerpts),
    license: "public-domain",
    copies: document.pdf_url
      ? [{ url: document.pdf_url, format: "pdf", version: "published", license: "public-domain", host: "GovInfo", source: "federal-register", storable: true }]
      : [],
    landingUrl: document.html_url ?? null,
    face: rule
      ? { jurisdiction: "United States (federal)", path: [...agencies.slice(0, 2), document.type ?? "Rule"], heading: document.title.trim().slice(0, 2000), asOf: isoDateOf(document.publication_date) }
      : { publisher: agencies[0], published: isoDateOf(document.publication_date), genre: document.type },
  };
}

export function federalRegisterParams(input: ResearchQuery): Record<string, string | number | undefined> {
  return {
    "conditions[term]": input.text.trim(),
    "conditions[publication_date][gte]": input.yearFrom ? `${input.yearFrom}-01-01` : undefined,
    "conditions[publication_date][lte]": input.yearTo ? `${input.yearTo}-12-31` : undefined,
    order: input.sort === "recent" ? "newest" : "relevance",
    per_page: PAGE_SIZE,
  };
}

export const federalRegisterAdapter: ResearchAdapter = {
  info: researchSource("federal-register")!,

  async search(input, ctx, cursor) {
    if (!input.text.trim()) return { candidates: [], total: 0, next: null };
    const page = Math.max(1, Number(cursor ?? 1) || 1);
    const result = await ctx.fetchJson<FederalRegisterPage>(`${BASE}${query({ ...federalRegisterParams(input), page })}`);
    const documents = result?.results ?? [];
    return {
      candidates: documents
        .map((document, index) => candidateFromFederalRegister(document, (page - 1) * PAGE_SIZE + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: result?.count ?? null,
      next: result?.total_pages && page < result.total_pages ? String(page + 1) : null,
    };
  },

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "fr") return null;
    const document = await ctx.fetchJson<FederalRegisterDocument>(
      `https://www.federalregister.gov/api/v1/documents/${encodeURIComponent(identifier.value)}.json`
    );
    return document ? candidateFromFederalRegister(document) : null;
  },
};
