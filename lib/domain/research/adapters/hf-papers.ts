/**
 * Hugging Face Papers adapter — the ML papers the community is reading
 * (RESEARCH-READER-PLAN.md §5.1, CS & ML pack). Every paper is an arXiv
 * record, so results merge with arXiv / Semantic Scholar by arXiv id; what
 * this source adds is the ranking signal (what people are discussing now).
 *
 * API: `GET https://huggingface.co/api/papers/search?q=&limit=`. It has no
 * offset, so "More" asks for a longer list and keeps the new tail. Its
 * `ai_summary` is machine-written and is NOT used as the Work's TLDR (that
 * field is source-written summaries only).
 */

import { isoDateOf, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://huggingface.co/api/papers/search";
const PAGE_SIZE = 25;
/** The search answers at most this many. */
const MAX_RESULTS = 120;

export interface HfPaperHit {
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    publishedAt?: string;
    upvotes?: number;
    authors?: Array<{ name?: string; hidden?: boolean }>;
  };
}

export function candidateFromHfPaper(hit: HfPaperHit, rank?: number): WorkCandidate | null {
  const paper = hit.paper;
  if (!paper?.id || !paper.title) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "arxiv", paper.id);
  if (!identifiers.arxiv?.length) return null;
  const id = identifiers.arxiv[0];
  return {
    source: "hf-papers",
    rank,
    identifiers,
    type: "preprint",
    title: paper.title.replace(/\s+/g, " ").trim(),
    authors: (paper.authors ?? [])
      .filter((author) => author.name && !author.hidden)
      .map((author) => ({ name: author.name!.trim() })),
    year: yearOf(paper.publishedAt),
    venue: "arXiv",
    abstract: paper.summary?.replace(/\s+/g, " ").trim() || null,
    copies: [{ url: `https://arxiv.org/pdf/${id}`, format: "pdf", version: "submitted", license: null, host: "arXiv", source: "hf-papers", storable: false }],
    landingUrl: `https://huggingface.co/papers/${id}`,
    face: { server: "arXiv", published: isoDateOf(paper.publishedAt) },
  };
}

export const hfPapersAdapter: ResearchAdapter = {
  info: researchSource("hf-papers")!,

  async search(input, ctx, cursor) {
    const text = input.text.trim();
    if (!text) return { candidates: [], total: 0, next: null };
    const offset = Math.max(0, Number(cursor ?? 0) || 0);
    const limit = Math.min(offset + PAGE_SIZE, MAX_RESULTS);
    const hits = (await ctx.fetchJson<HfPaperHit[]>(`${BASE}${query({ q: text, limit })}`)) ?? [];
    const page = Array.isArray(hits) ? hits.slice(offset, limit) : [];
    return {
      candidates: page
        .map((hit, index) => candidateFromHfPaper(hit, offset + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: null,
      next: hits.length >= limit && limit < MAX_RESULTS ? String(limit) : null,
    };
  },
};
