/**
 * Zotero ⇄ Work mapping (pure, client-safe) — the testable half of the
 * one-way sync and "Save to Zotero" (server/zotero.ts).
 */

import type { ReaderLocator } from "@/lib/domain/reader/types";
import type { Work, WorkIdentifiers } from "../types";
import { candidateFromCsl, workFromCandidate, type CslItem } from "./csl";

export interface ZoteroObject<T> {
  key: string;
  version: number;
  data: T;
  csljson?: CslItem;
}

export interface ZoteroCollection {
  key: string;
  name: string;
  parentCollection: string | false;
}

export interface ZoteroItemData {
  key: string;
  itemType: string;
  title?: string;
  collections?: string[];
  parentItem?: string;
  contentType?: string;
  linkMode?: string;
  annotationType?: string;
  annotationText?: string;
  annotationComment?: string;
  annotationColor?: string;
  annotationPageLabel?: string;
  annotationPosition?: string;
  extra?: string;
}

/** Zotero's annotation palette → the reader's five colours. */
export function zoteroColor(hex: string | undefined): "yellow" | "green" | "blue" | "pink" | "purple" {
  switch ((hex ?? "").toLowerCase()) {
    case "#5fb236":
      return "green";
    case "#2ea8e5":
      return "blue";
    case "#ff6666":
    case "#e56eee":
    case "#f19837":
      return "pink";
    case "#a28ae5":
      return "purple";
    default:
      return "yellow";
  }
}

/** A Zotero item → a Work. The item's web-library page is the link of last resort. */
export function workFromZoteroItem(item: ZoteroObject<ZoteroItemData>, userId: number, account: string | null | undefined): Work | null {
  const extra: WorkIdentifiers = { zotero: [`${userId}/${item.key}`] };
  // Zotero's "Extra" field carries PMID / arXiv lines ("PMID: 123", "arXiv: 1706.03762").
  const lines = item.data.extra ?? "";
  const csl: CslItem = { ...(item.csljson ?? {}), title: item.csljson?.title ?? item.data.title };
  const pmid = lines.match(/^PMID:\s*(\d+)/im)?.[1];
  const arxiv = lines.match(/^arXiv:\s*([\w./-]+)/im)?.[1];
  if (pmid && !csl.PMID) csl.PMID = pmid;
  if (arxiv && !csl.note) csl.note = `arXiv:${arxiv}`;
  const candidate = candidateFromCsl(csl, "zotero", extra);
  if (!candidate) return null;
  if (!candidate.landingUrl) {
    candidate.landingUrl = account ? `https://www.zotero.org/${encodeURIComponent(account)}/items/${item.key}` : `https://www.zotero.org/users/${userId}/items/${item.key}`;
  }
  return workFromCandidate(candidate);
}

/** Zotero's annotation position JSON → the 0-based page. */
function pageIndexOf(position: string | undefined): number | undefined {
  try {
    const parsed = JSON.parse(position ?? "{}") as { pageIndex?: number };
    return typeof parsed.pageIndex === "number" ? parsed.pageIndex : undefined;
  } catch {
    return undefined;
  }
}

export function locatorFromZoteroAnnotation(data: ZoteroItemData): ReaderLocator {
  const page = pageIndexOf(data.annotationPosition);
  const label = data.annotationPageLabel ? `Page ${data.annotationPageLabel}` : page !== undefined ? `Page ${page + 1}` : undefined;
  return {
    locations: page !== undefined ? { page } : {},
    ...(data.annotationText ? { text: { highlight: data.annotationText.slice(0, 20_000) } } : {}),
    label: data.annotationType === "image" || data.annotationType === "ink" ? `${label ?? ""} · ${data.annotationType === "image" ? "image area" : "drawing"} (from Zotero)`.replace(/^ · /, "") : label,
  };
}

export const ITEM_TYPES: Record<string, string> = {
  article: "journalArticle",
  preprint: "preprint",
  book: "book",
  chapter: "bookSection",
  thesis: "thesis",
  report: "report",
  dataset: "dataset",
  case: "case",
  statute: "statute",
  patent: "patent",
  webpage: "webpage",
};

/** "Ada Lovelace" → { firstName: "Ada", lastName: "Lovelace" }; one-word names stay whole. */
function creator(name: string): Record<string, string> {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { creatorType: "author", name: name.trim() };
  return { creatorType: "author", firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}

/** A Work → a Zotero item. Fields a type doesn't have go in Extra (Zotero's own convention). */
export function zoteroItemFor(work: Work, collectionKey: string | null): Record<string, unknown> {
  const itemType = ITEM_TYPES[work.type] ?? "document";
  const doi = work.identifiers.doi?.[0];
  const extra: string[] = [];
  const item: Record<string, unknown> = {
    itemType,
    title: work.title,
    creators: work.authors.slice(0, 100).map((author) => creator(author.name)),
    date: (work.face.published as string | undefined) ?? (work.year ? String(work.year) : ""),
    url: work.landingUrl ?? "",
    abstractNote: work.abstract ?? "",
    collections: collectionKey ? [collectionKey] : [],
    tags: [],
  };
  if (itemType === "journalArticle") {
    Object.assign(item, {
      publicationTitle: work.venue ?? "",
      volume: (work.face.volume as string) ?? "",
      issue: (work.face.issue as string) ?? "",
      pages: (work.face.pages as string) ?? "",
      DOI: doi ?? "",
    });
  } else if (itemType === "preprint") {
    Object.assign(item, { repository: work.venue ?? "", DOI: doi ?? "", archiveID: work.identifiers.arxiv?.[0] ? `arXiv:${work.identifiers.arxiv[0]}` : "" });
  } else if (doi) {
    extra.push(`DOI: ${doi}`);
  }
  if (work.identifiers.pmid?.[0]) extra.push(`PMID: ${work.identifiers.pmid[0]}`);
  if (extra.length) item.extra = extra.join("\n");
  return item;
}

