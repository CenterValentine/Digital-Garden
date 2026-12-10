/**
 * A paper's reflowable full text (RESEARCH-READER-PLAN.md §9.2): structured
 * HTML sections the reader renders as a synthetic foliate book, so a paper
 * gets everything a book has — themes, CFI marks, search, contents, speed
 * read — instead of a fixed-layout PDF.
 *
 * Sources, best first:
 * - Europe PMC full-text XML (JATS) for open-access PubMed Central articles
 *   (`/{PMCID}/fullTextXML`), converted here;
 * - arXiv's HTML rendering (LaTeXML, `arxiv.org/html/{id}`), split by section.
 *
 * Why a converter of our own: the maintained JS JATS packages (`jats-xml`,
 * Curvenote) expose types and accessors, not an HTML rendering; JATS's
 * reading-relevant core (sections, paragraphs, figures, tables, lists, refs,
 * inline formatting, MathML) is small and maps one-to-one onto HTML.
 *
 * Fetched on demand through the guarded reader fetch; never stored. The
 * client still runs every section through the reader's sanitizer.
 */

import "server-only";
import { readerFetch, readerFetchJson } from "@/lib/domain/reader/server/http";
import type { ReflowFormat, WorkIdentifiers } from "../types";
import { ECFR_RENDERER, ecfrSectionUrl } from "../adapters/ecfr";
import { arxivHtmlToSections, ecfrToSections, FullTextUnavailable, jatsToSections, opinionsToSections, type FullTextDto } from "../fulltext-convert";

export { FullTextUnavailable, type FullTextDto, type FullTextSection } from "../fulltext-convert";

const MAX_FULLTEXT_BYTES = 12 * 1024 * 1024;

/** The reflowable sources this Work might have (cheap check — no fetch). */
export function reflowCandidates(identifiers: WorkIdentifiers): ReflowFormat[] {
  const out: ReflowFormat[] = [];
  if (identifiers.cfr?.some((value) => value.split(" ")[2]?.includes("."))) out.push("ecfr");
  if (identifiers.courtlistener?.length) out.push("opinion");
  if (identifiers.pmcid?.length) out.push("jats");
  if (identifiers.arxiv?.length) out.push("arxiv-html");
  return out;
}

export async function loadFullText(identifiers: WorkIdentifiers, options: { courtListenerKey?: string | null } = {}): Promise<FullTextDto> {
  const cfr = identifiers.cfr?.find((value) => value.split(" ")[2]?.includes("."));
  if (cfr) return loadEcfrSection(cfr);
  const opinion = identifiers.courtlistener?.[0];
  if (opinion) return loadOpinions(opinion, options.courtListenerKey ?? null);
  const pmcid = identifiers.pmcid?.[0];
  if (pmcid) {
    try {
      return await loadEuropePmcJats(pmcid);
    } catch {
      // Not in the OA subset — try the next source.
    }
  }
  const arxiv = identifiers.arxiv?.[0];
  if (arxiv) {
    try {
      return await loadArxivHtml(arxiv);
    } catch {
      // No HTML rendering for this paper (LaTeXML failed or too old).
    }
  }
  throw new FullTextUnavailable("No reflowable full text is available for this paper");
}

// ── Europe PMC (JATS) ────────────────────────────────────────────────────

export async function loadEuropePmcJats(pmcid: string): Promise<FullTextDto> {
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/${encodeURIComponent(pmcid)}/fullTextXML`;
  const result = await readerFetch(url, { accept: "application/xml", maxBytes: MAX_FULLTEXT_BYTES, timeoutMs: 20_000 });
  return { ...jatsToSections(result.body.toString("utf8"), pmcid), sourceUrl: `https://europepmc.org/article/PMC/${pmcid}`, host: "Europe PMC" };
}

// ── arXiv HTML (LaTeXML) ─────────────────────────────────────────────────

export async function loadArxivHtml(arxivId: string): Promise<FullTextDto> {
  const url = `https://arxiv.org/html/${encodeURIComponent(arxivId).replace(/%2F/g, "/")}`;
  const result = await readerFetch(url, { accept: "text/html", maxBytes: MAX_FULLTEXT_BYTES, timeoutMs: 25_000 });
  return { ...arxivHtmlToSections(result.body.toString("utf8"), result.url), sourceUrl: result.url, host: "arXiv" };
}


// ── eCFR (regulations) ───────────────────────────────────────────────────

export async function loadEcfrSection(cfr: string): Promise<FullTextDto> {
  const [title, , section] = cfr.split(" ");
  const part = section.split(".")[0];
  const url = `${ECFR_RENDERER}/title-${title}?part=${encodeURIComponent(part)}&section=${encodeURIComponent(section)}`;
  const result = await readerFetch(url, { accept: "text/html", maxBytes: MAX_FULLTEXT_BYTES, timeoutMs: 20_000 });
  return { ...ecfrToSections(result.body.toString("utf8"), `${title} CFR § ${section}`), sourceUrl: ecfrSectionUrl(title, section), host: "eCFR (current)" };
}

// ── CourtListener (court opinions — needs a token) ───────────────────────

const COURTLISTENER = "https://www.courtlistener.com/api/rest/v4";

export async function loadOpinions(courtListenerId: string, key: string | null): Promise<FullTextDto> {
  const cluster = courtListenerId.match(/^opinion\/(\d+)$/)?.[1];
  if (!cluster) throw new FullTextUnavailable("Not a CourtListener opinion");
  if (!key) throw new FullTextUnavailable("Reading opinions here needs a free CourtListener key — connect one in Settings → Reader (Research source keys); meanwhile open it at CourtListener");
  const headers = { Authorization: `Token ${key}` };
  const clusterDoc = await readerFetchJson<{ case_name?: string; sub_opinions?: string[]; absolute_url?: string }>(
    `${COURTLISTENER}/clusters/${cluster}/?fields=case_name,sub_opinions,absolute_url`,
    { headers, timeoutMs: 20_000 }
  );
  const opinions = await Promise.all(
    (clusterDoc.sub_opinions ?? []).slice(0, 12).map((url) =>
      readerFetchJson<{ type?: string; author_str?: string; html_with_citations?: string; plain_text?: string }>(
        `${url}${url.includes("?") ? "&" : "?"}fields=type,author_str,html_with_citations,plain_text`,
        { headers, timeoutMs: 25_000, maxBytes: MAX_FULLTEXT_BYTES }
      ).catch(() => null)
    )
  );
  const converted = opinionsToSections(
    clusterDoc.case_name ?? "Opinion",
    opinions.filter((entry): entry is NonNullable<typeof entry> => entry !== null).map((entry) => ({ type: entry.type, author: entry.author_str || undefined, html: entry.html_with_citations, text: entry.plain_text }))
  );
  if (!converted.sections.length) throw new FullTextUnavailable("CourtListener has no text for this opinion yet");
  return { ...converted, sourceUrl: `https://www.courtlistener.com${clusterDoc.absolute_url ?? `/opinion/${cluster}/`}`, host: "CourtListener" };
}
