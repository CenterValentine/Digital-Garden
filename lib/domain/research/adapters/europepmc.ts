/**
 * Europe PMC adapter — life-sciences literature: PubMed records, PubMed
 * Central full text and preprints (bioRxiv, medRxiv, Research Square…) in one
 * index (RESEARCH-READER-PLAN.md §5.1, Biomedicine pack).
 *
 * API: https://europepmc.org/RestfulWebService. `resultType=core` carries the
 * abstract, author ORCIDs, licence and full-text links in one call; paging is
 * by `cursorMark`. Resolving a DOI here is what teaches a Work its PMCID — the
 * key to reading it reflowed from JATS (server/fulltext.ts).
 */

import {
  isoDateOf,
  isStorableLicense,
  normalizeLicense,
  plainText,
  query,
  yearOf,
  type ResearchAdapter,
} from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { ResearchQuery, WorkCandidate, WorkCopy, WorkIdentifier, WorkIdentifiers } from "../types";

const BASE = "https://www.ebi.ac.uk/europepmc/webservices/rest";
const PAGE_SIZE = 25;

interface EpmcAuthor {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  collectiveName?: string;
  authorId?: { type?: string; value?: string };
}

export interface EpmcResult {
  id: string;
  /** MED (PubMed), PMC, PPR (preprint), AGR, CBA, CTX, ETH, HIR, PAT. */
  source: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  authorList?: { author?: EpmcAuthor[] };
  journalInfo?: {
    volume?: string;
    issue?: string;
    printPublicationDate?: string;
    yearOfPublication?: number;
    journal?: { title?: string; issn?: string; essn?: string };
  };
  bookOrReportDetails?: { publisher?: string; yearOfPublication?: number };
  pubYear?: string;
  pageInfo?: string;
  abstractText?: string;
  firstPublicationDate?: string;
  pubTypeList?: { pubType?: string[] };
  keywordList?: { keyword?: string[] };
  fullTextUrlList?: {
    fullTextUrl?: Array<{ availabilityCode?: string; documentStyle?: string; site?: string; url?: string }>;
  };
  isOpenAccess?: "Y" | "N";
  license?: string;
  citedByCount?: number;
}

interface EpmcSearch {
  hitCount?: number;
  nextCursorMark?: string;
  resultList?: { result?: EpmcResult[] };
}

function quoted(value: string): string {
  return `"${value.replace(/"/g, "")}"`;
}

/** Europe PMC query syntax: free text plus fielded clauses, AND-ed. */
export function europePmcQuery(input: ResearchQuery): string {
  const parts = [input.text.trim() ? `(${input.text.trim()})` : ""];
  if (input.author) parts.push(`AUTH:${quoted(input.author)}`);
  if (input.venue) parts.push(`JOURNAL:${quoted(input.venue)}`);
  if (input.yearFrom || input.yearTo) parts.push(`PUB_YEAR:[${input.yearFrom ?? 1000} TO ${input.yearTo ?? 3000}]`);
  if (input.openAccess) parts.push("OPEN_ACCESS:y");
  const types = input.types ?? [];
  // Preprints are their own source (PPR); everything else is peer-reviewed literature.
  if (types.length && types.every((type) => type === "preprint")) parts.push("SRC:PPR");
  else if (types.length && !types.includes("preprint")) parts.push("NOT SRC:PPR");
  return parts.filter(Boolean).join(" AND ");
}

const SORT: Record<string, string | null> = {
  relevance: null,
  recent: "P_PDATE_D desc",
  cited: "CITED desc",
};

export function candidateFromEuropePmc(result: EpmcResult, rank?: number): WorkCandidate {
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "doi", result.doi);
  if (result.source === "MED" || result.pmid) addIdentifier(identifiers, "pmid", result.pmid);
  addIdentifier(identifiers, "pmcid", result.pmcid);

  const preprint = result.source === "PPR";
  const license = normalizeLicense(result.license);
  const storable = isStorableLicense(license);
  const copies: WorkCopy[] = [];
  for (const link of result.fullTextUrlList?.fullTextUrl ?? []) {
    if (link.availabilityCode !== "OA" || !link.url) continue;
    const format = link.documentStyle === "pdf" ? "pdf" : link.documentStyle === "html" ? "html" : null;
    if (!format) continue;
    copies.push({
      url: link.url,
      format,
      version: preprint ? "submitted" : "published",
      license,
      host: link.site === "Europe_PMC" ? "Europe PMC" : link.site ?? "Europe PMC",
      source: "europepmc",
      storable: storable && link.site === "Europe_PMC",
    });
  }

  const journal = result.journalInfo;
  const published = isoDateOf(journal?.printPublicationDate ?? result.firstPublicationDate);

  return {
    source: "europepmc",
    rank,
    identifiers,
    type: preprint ? "preprint" : "article",
    title: plainText(result.title)?.replace(/\.$/, "") ?? undefined,
    authors: (result.authorList?.author ?? [])
      .map((author) => ({
        name: (author.collectiveName ?? ([author.firstName, author.lastName].filter(Boolean).join(" ") || author.fullName || "")).trim(),
        ...(author.authorId?.type === "ORCID" && author.authorId.value ? { orcid: author.authorId.value } : {}),
      }))
      .filter((author) => author.name),
    year: yearOf(result.pubYear ?? journal?.yearOfPublication ?? result.bookOrReportDetails?.yearOfPublication),
    venue: preprint ? result.bookOrReportDetails?.publisher ?? null : journal?.journal?.title ?? null,
    abstract: plainText(result.abstractText),
    copies,
    license,
    citedByCount: result.citedByCount ?? null,
    landingUrl: `https://europepmc.org/article/${result.source}/${result.id}`,
    face: {
      volume: journal?.volume,
      issue: journal?.issue,
      pages: result.pageInfo,
      issn: [journal?.journal?.issn, journal?.journal?.essn].filter(Boolean),
      published,
      fields: result.keywordList?.keyword?.slice(0, 20),
      genre: result.pubTypeList?.pubType?.[0],
      // The journal version ("Preprint of") is a PMID here; the face's publishedAs is a DOI, so it comes from bioRxiv/Crossref.
      ...(preprint ? { server: result.bookOrReportDetails?.publisher } : {}),
    },
  };
}

/** The Europe PMC clause that finds exactly one identifier. */
function lookupClause(identifier: WorkIdentifier): string | null {
  switch (identifier.scheme) {
    case "pmid":
      return `EXT_ID:${identifier.value} AND SRC:MED`;
    case "pmcid":
      return `PMCID:${identifier.value}`;
    case "doi":
      return `DOI:${quoted(identifier.value)}`;
    default:
      return null;
  }
}

export const europePmcAdapter: ResearchAdapter = {
  info: researchSource("europepmc")!,

  async search(input, ctx, cursor) {
    const result = await ctx.fetchJson<EpmcSearch>(
      `${BASE}/search${query({
        query: europePmcQuery(input),
        format: "json",
        resultType: "core",
        pageSize: PAGE_SIZE,
        cursorMark: cursor ?? "*",
        sort: SORT[input.sort ?? "relevance"],
      })}`
    );
    const items = result?.resultList?.result ?? [];
    // cursorMark pages carry no offset, so rank is within the page.
    return {
      candidates: items.map((item, index) => candidateFromEuropePmc(item, index)),
      total: result?.hitCount ?? null,
      next: items.length === PAGE_SIZE && result?.nextCursorMark && result.nextCursorMark !== cursor ? result.nextCursorMark : null,
    };
  },

  async resolve(identifier, ctx) {
    const clause = lookupClause(identifier);
    if (!clause) return null;
    const result = await ctx.fetchJson<EpmcSearch>(
      `${BASE}/search${query({ query: clause, format: "json", resultType: "core", pageSize: 1 })}`
    );
    const item = result?.resultList?.result?.[0];
    return item ? candidateFromEuropePmc(item) : null;
  },
};
