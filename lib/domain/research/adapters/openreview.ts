/**
 * OpenReview adapter — ML conference and journal submissions (ICLR, NeurIPS,
 * TMLR, ACL ARR…) as their venues list them (RESEARCH-READER-PLAN.md §5.1,
 * CS & ML pack). Discover-only: lookups by id answer anonymous callers with a
 * bot challenge (verified 2026-10-20), while search stays open.
 *
 * API v2: https://docs.openreview.net/reference/api-v2. Records imported from
 * DBLP (`domain: "DBLP.org"`) are skipped: they duplicate the indexes, their
 * licence is DBLP's metadata licence (not the paper's), and their PDFs point at
 * publishers.
 */

import { isStorableLicense, normalizeLicense, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkCopy, WorkIdentifiers } from "../types";

const BASE = "https://api2.openreview.net";
const SITE = "https://openreview.net";
const PAGE_SIZE = 25;

type Valued<T> = { value?: T } | undefined;

export interface OpenReviewNote {
  id: string;
  forum?: string;
  domain?: string;
  license?: string;
  /** Publication, creation and true-creation dates, in ms. */
  pdate?: number;
  cdate?: number;
  tcdate?: number;
  content?: {
    title?: Valued<string>;
    abstract?: Valued<string>;
    /** Venue submissions list names; public articles list `{ fullname, username }`. */
    authors?: Valued<Array<string | { fullname?: string }>>;
    venue?: Valued<string>;
    venueid?: Valued<string>;
    pdf?: Valued<string>;
    keywords?: Valued<string[]>;
    TLDR?: Valued<string>;
  };
}

interface OpenReviewSearch {
  notes?: OpenReviewNote[];
  count?: number;
}

/** Venues that mean "under review / not accepted": the record is a preprint. */
const UNPUBLISHED = /submission|submitted to|under review|withdrawn|rejected/i;

export function candidateFromOpenReview(note: OpenReviewNote, rank?: number): WorkCandidate | null {
  if (note.domain === "DBLP.org") return null;
  const content = note.content ?? {};
  const title = content.title?.value?.trim();
  if (!title) return null;
  const forum = note.forum ?? note.id;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "openreview", forum);

  const venue = content.venue?.value?.trim() || null;
  const license = normalizeLicense(note.license);
  const pdf = content.pdf?.value;
  const copies: WorkCopy[] = [];
  // Native submissions keep their PDF on OpenReview ("/pdf/<hash>.pdf").
  if (pdf?.startsWith("/pdf")) {
    copies.push({
      url: `${SITE}${pdf}`,
      format: "pdf",
      version: venue && UNPUBLISHED.test(venue) ? "submitted" : "accepted",
      license,
      host: "OpenReview",
      source: "openreview",
      storable: isStorableLicense(license),
    });
  }
  const published = note.pdate ?? note.cdate ?? note.tcdate;
  return {
    source: "openreview",
    rank,
    identifiers,
    type: venue && UNPUBLISHED.test(venue) ? "preprint" : "article",
    title,
    authors: (content.authors?.value ?? [])
      .map((author) => ({ name: (typeof author === "string" ? author : author?.fullname ?? "").trim() }))
      .filter((author) => author.name),
    year: published ? yearOf(new Date(published).getUTCFullYear()) : null,
    venue,
    abstract: content.abstract?.value?.trim() || null,
    copies,
    license,
    landingUrl: `${SITE}/forum?id=${forum}`,
    face: {
      published: published ? new Date(published).toISOString().slice(0, 10) : undefined,
      fields: content.keywords?.value?.slice(0, 20),
      genre: content.venueid?.value,
      ...(venue && UNPUBLISHED.test(venue) ? { server: "OpenReview" } : {}),
    },
  };
}

export const openReviewAdapter: ResearchAdapter = {
  info: researchSource("openreview")!,

  async search(input, ctx, cursor) {
    const text = input.text.trim();
    if (!text) return { candidates: [], total: 0, next: null };
    const offset = Math.max(0, Number(cursor ?? 0) || 0);
    const result = await ctx.fetchJson<OpenReviewSearch>(
      `${BASE}/notes/search${query({ term: text, type: "terms", content: "all", source: "forum", limit: PAGE_SIZE, offset })}`
    );
    const notes = result?.notes ?? [];
    const next = offset + PAGE_SIZE;
    return {
      candidates: notes
        .map((note, index) => candidateFromOpenReview(note, offset + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: result?.count ?? null,
      next: notes.length === PAGE_SIZE && next < (result?.count ?? 0) ? String(next) : null,
    };
  },
};
