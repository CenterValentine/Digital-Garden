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
import { readerFetch } from "@/lib/domain/reader/server/http";
import type { WorkIdentifiers } from "../types";
import { arxivHtmlToSections, FullTextUnavailable, jatsToSections, type FullTextDto } from "../fulltext-convert";

export { FullTextUnavailable, type FullTextDto, type FullTextSection } from "../fulltext-convert";

const MAX_FULLTEXT_BYTES = 12 * 1024 * 1024;

/** The reflowable sources this Work might have (cheap check — no fetch). */
export function reflowCandidates(identifiers: WorkIdentifiers): Array<"jats" | "arxiv-html"> {
  const out: Array<"jats" | "arxiv-html"> = [];
  if (identifiers.pmcid?.length) out.push("jats");
  if (identifiers.arxiv?.length) out.push("arxiv-html");
  return out;
}

export async function loadFullText(identifiers: WorkIdentifiers): Promise<FullTextDto> {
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

