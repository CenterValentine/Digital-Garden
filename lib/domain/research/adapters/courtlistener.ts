/**
 * CourtListener adapter — US case law (RESEARCH-READER-PLAN.md §5.5, Law (US)
 * pack). Free Law Project's open archive of opinions from federal and state
 * courts.
 *
 * API v4 search answers anonymous callers; a free token (the user's own, or
 * the app's COURTLISTENER_API_KEY) raises the limit and unlocks opinion
 * text (server/fulltext.ts). A pasted reporter citation resolves by an EXACT
 * quoted citation search — unquoted, "410 U.S. 113" also matches
 * "113 S. Ct. 410".
 */

import { isoDateOf, query, yearOf, type AdapterContext, type ResearchAdapter } from "../adapter";
import { addIdentifier, formatCaseCitation } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://www.courtlistener.com/api/rest/v4/search/";
const SITE = "https://www.courtlistener.com";

export interface CourtListenerResult {
  caseName?: string;
  caseNameFull?: string;
  court?: string;
  court_citation_string?: string;
  dateFiled?: string;
  docketNumber?: string;
  citation?: string[];
  cluster_id?: number;
  absolute_url?: string;
  judge?: string;
  citeCount?: number;
  syllabus?: string;
  opinions?: Array<{ id?: number; snippet?: string; download_url?: string | null }>;
}

interface CourtListenerPage {
  count?: number;
  next?: string | null;
  results?: CourtListenerResult[];
}

function headers(ctx: AdapterContext): Record<string, string> | undefined {
  const key = ctx.credential("courtlistener");
  return key ? { Authorization: `Token ${key}` } : undefined;
}

export function candidateFromCourtListener(result: CourtListenerResult, rank?: number): WorkCandidate | null {
  if (!result.caseName || !result.cluster_id) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "courtlistener", `opinion/${result.cluster_id}`);
  for (const citation of result.citation ?? []) addIdentifier(identifiers, "case", citation);
  const citations = (identifiers.case ?? []).map(formatCaseCitation);
  const snippet = result.syllabus?.trim() || result.opinions?.[0]?.snippet?.replace(/\s+/g, " ").trim() || null;
  return {
    source: "courtlistener",
    rank,
    identifiers,
    type: "case",
    title: result.caseName.trim(),
    authors: [],
    year: yearOf(result.dateFiled),
    venue: result.court ?? null,
    abstract: snippet && snippet.length > 40 ? snippet.slice(0, 1_500) : null,
    citedByCount: result.citeCount ?? null,
    landingUrl: result.absolute_url ? `${SITE}${result.absolute_url}` : null,
    face: {
      court: result.court,
      decided: isoDateOf(result.dateFiled),
      docket: result.docketNumber || undefined,
      citations: citations.length ? citations : undefined,
      judges: result.judge ? result.judge.split(/,\s*/).filter(Boolean).slice(0, 20) : undefined,
    },
  };
}

/** The `cursor` from a v4 `next` URL (opaque; passed back as is). */
function cursorOf(next: string | null | undefined): string | null {
  if (!next) return null;
  try {
    return new URL(next).searchParams.get("cursor");
  } catch {
    return null;
  }
}

export const courtListenerAdapter: ResearchAdapter = {
  info: researchSource("courtlistener")!,

  async search(input, ctx, cursor) {
    const text = input.text.trim();
    if (!text) return { candidates: [], total: 0, next: null };
    const page = await ctx.fetchJson<CourtListenerPage>(
      `${BASE}${query({
        q: text,
        type: "o",
        filed_after: input.yearFrom ? `${input.yearFrom}-01-01` : null,
        filed_before: input.yearTo ? `${input.yearTo}-12-31` : null,
        order_by: input.sort === "recent" ? "dateFiled desc" : input.sort === "cited" ? "citeCount desc" : null,
        cursor,
      })}`,
      { headers: headers(ctx) }
    );
    const results = page?.results ?? [];
    return {
      candidates: results
        .map((result, index) => candidateFromCourtListener(result, index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: page?.count ?? null,
      next: cursorOf(page?.next),
    };
  },

  async resolve(identifier, ctx) {
    let q: string | null = null;
    if (identifier.scheme === "case") q = `citation:"${formatCaseCitation(identifier.value)}"`;
    if (identifier.scheme === "courtlistener") {
      const id = identifier.value.match(/^opinion\/(\d+)$/)?.[1];
      if (id) q = `cluster_id:${id}`;
    }
    if (!q) return null;
    const page = await ctx.fetchJson<CourtListenerPage>(`${BASE}${query({ q, type: "o" })}`, { headers: headers(ctx) });
    const result = page?.results?.[0];
    return result ? candidateFromCourtListener(result) : null;
  },
};
