/**
 * Citation files → Works (pure; RESEARCH-READER-PLAN.md §5.6 "Import").
 *
 * Every other reference manager (Mendeley, Paperpile, EndNote, JabRef,
 * ReadCube) exports BibTeX / BibLaTeX, RIS or CSL-JSON. citation-js (MIT)
 * parses all three into CSL-JSON — the format Zotero also speaks — so one
 * mapper, `workFromCsl`, turns any of them (and Zotero items) into a Work.
 *
 * Why citation-js and not our own parsers: BibTeX's escaping, string macros
 * and name grammar ("von Neumann, Jr., John") are a long tail the library
 * already handles; CLAUDE.md "prefer a maintained library".
 */

import { plugins } from "@citation-js/core";
import "@citation-js/plugin-bibtex";
import "@citation-js/plugin-ris";
import { isoDateOf, plainText, yearOf } from "../adapter";
import { addIdentifier, normalizeArxiv } from "../identifiers";
import { mergeCandidates } from "../merge";
import type { Work, WorkCandidate, WorkIdentifiers, WorkType } from "../types";

/** A CSL-JSON item, the fields we read. */
export interface CslItem {
  id?: string | number;
  type?: string;
  title?: string;
  author?: Array<{ given?: string; family?: string; literal?: string; "non-dropping-particle"?: string; suffix?: string }>;
  editor?: CslItem["author"];
  issued?: { "date-parts"?: Array<Array<number | string>>; raw?: string; literal?: string };
  "container-title"?: string;
  "collection-title"?: string;
  publisher?: string;
  volume?: string | number;
  issue?: string | number;
  page?: string;
  abstract?: string;
  DOI?: string;
  PMID?: string;
  PMCID?: string;
  ISBN?: string;
  ISSN?: string;
  URL?: string;
  genre?: string;
  number?: string | number;
  archive?: string;
  "archive_location"?: string;
  note?: string;
  keyword?: string;
  "citation-key"?: string;
}

const TYPES: Record<string, WorkType> = {
  article: "article",
  "article-journal": "article",
  "article-magazine": "article",
  "article-newspaper": "article",
  "paper-conference": "article",
  review: "article",
  "review-book": "article",
  book: "book",
  chapter: "chapter",
  "entry-encyclopedia": "chapter",
  "entry-dictionary": "chapter",
  thesis: "thesis",
  report: "report",
  dataset: "dataset",
  "legal_case": "case",
  legislation: "statute",
  bill: "statute",
  regulation: "regulation",
  patent: "patent",
  webpage: "webpage",
  "post-weblog": "webpage",
  post: "webpage",
  manuscript: "other",
  document: "other",
};

function cslName(person: NonNullable<CslItem["author"]>[number]): string {
  if (person.literal) return person.literal.trim();
  return [person.given, person["non-dropping-particle"], person.family, person.suffix].filter(Boolean).join(" ").trim();
}

function cslDate(issued: CslItem["issued"]): string | undefined {
  const parts = issued?.["date-parts"]?.[0];
  if (parts?.length) {
    return isoDateOf(
      parts
        .slice(0, 3)
        .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, "0")))
        .join("-")
    );
  }
  return isoDateOf(issued?.raw ?? issued?.literal);
}

/** arXiv ids hide in an `archive` + `number` pair, arXiv DOIs (10.48550), URLs and notes. */
function arxivOf(item: CslItem): string | null {
  if (item.archive?.toLowerCase() === "arxiv") {
    const id = normalizeArxiv(String(item.number ?? item["archive_location"] ?? ""));
    if (id) return id;
  }
  const doi = item.DOI?.match(/^10\.48550\/arxiv\.(.+)$/i);
  if (doi) {
    const id = normalizeArxiv(doi[1]);
    if (id) return id;
  }
  for (const text of [item.URL, item.note]) {
    const match = text?.match(/arxiv(?:\.org\/(?:abs|pdf)\/|:\s*)([a-z-]+\/\d{7}|\d{4}\.\d{4,5})/i);
    const id = match ? normalizeArxiv(match[1]) : null;
    if (id) return id;
  }
  return null;
}

/** One CSL item → a candidate (source `import:<format>`), or null without a title. */
export function candidateFromCsl(item: CslItem, source: string, extra: WorkIdentifiers = {}): WorkCandidate | null {
  const title = plainText(item.title);
  if (!title) return null;
  const identifiers: WorkIdentifiers = { ...extra };
  addIdentifier(identifiers, "doi", item.DOI);
  addIdentifier(identifiers, "pmid", item.PMID);
  addIdentifier(identifiers, "pmcid", item.PMCID);
  addIdentifier(identifiers, "arxiv", arxivOf(item));
  for (const isbn of String(item.ISBN ?? "").split(/[,;\s]+/)) addIdentifier(identifiers, "isbn", isbn);
  addIdentifier(identifiers, "url", item.URL);

  const published = cslDate(item.issued);
  const preprint = /preprint|arxiv|biorxiv|medrxiv|ssrn/i.test(`${item.genre ?? ""} ${item["container-title"] ?? ""} ${item.publisher ?? ""}`) && !item.volume;
  const mapped: WorkType = preprint ? "preprint" : TYPES[item.type ?? ""] ?? "other";
  // A @misc / "document" entry whose only home is arXiv is a preprint.
  const type: WorkType = mapped === "other" && identifiers.arxiv?.length && !identifiers.doi?.length ? "preprint" : mapped;
  const authors = (item.author?.length ? item.author : item.editor ?? []).map(cslName).filter(Boolean);
  const doi = identifiers.doi?.[0];
  return {
    source,
    identifiers,
    type,
    title,
    authors: authors.map((name) => ({ name })),
    year: yearOf(published),
    venue: item["container-title"] ?? item["collection-title"] ?? (type === "book" || type === "thesis" || type === "report" ? item.publisher ?? null : null),
    abstract: plainText(item.abstract),
    landingUrl: doi ? `https://doi.org/${doi}` : item.URL ?? null,
    face: {
      volume: item.volume !== undefined ? String(item.volume) : undefined,
      issue: item.issue !== undefined ? String(item.issue) : undefined,
      pages: item.page,
      publisher: item.publisher,
      issn: item.ISSN ? item.ISSN.split(/[,;\s]+/).filter(Boolean) : undefined,
      published,
      fields: item.keyword ? item.keyword.split(/[,;]\s*/).filter(Boolean).slice(0, 20) : undefined,
      genre: item.genre ?? item.type,
      ...(type === "preprint" ? { server: item.publisher ?? item["container-title"] } : {}),
    },
  };
}

/** A candidate → a Work on its own (no sources consulted). */
export function workFromCandidate(candidate: WorkCandidate): Work | null {
  return mergeCandidates([candidate])[0] ?? null;
}

export type CitationFormat = "bibtex" | "ris" | "csl-json";

export interface ParsedCitations {
  format: CitationFormat;
  items: CslItem[];
}

/** Detect the format and parse to CSL-JSON. Throws a readable error on anything else. */
export function parseCitationFile(text: string): ParsedCitations {
  const trimmed = text.replace(/^﻿/, "").trim();
  if (!trimmed) throw new Error("The file is empty");
  const detected = plugins.input.type(trimmed) as string;
  const format: CitationFormat | null = detected.startsWith("@biblatex") || detected.startsWith("@bibtex")
    ? "bibtex"
    : detected.startsWith("@ris")
      ? "ris"
      : detected.startsWith("@csl") || detected === "@else/json"
        ? "csl-json"
        : null;
  if (!format) throw new Error("Not a BibTeX, RIS or CSL-JSON file");
  const options = { generateGraph: false } as unknown as Parameters<typeof plugins.input.chain>[1];
  const items = plugins.input.chain(trimmed, options) as CslItem[];
  if (!Array.isArray(items) || !items.length) throw new Error("No references found in the file");
  return { format, items };
}
