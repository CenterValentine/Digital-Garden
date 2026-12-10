/**
 * eCFR adapter — the Code of Federal Regulations, current and point-in-time
 * (RESEARCH-READER-PLAN.md §5.5, §9.3, Law (US) pack). Each section is a
 * `regulation` Work whose face carries its place in the hierarchy (title →
 * chapter → part → subpart → §) and the date its text is current to.
 *
 * APIs: search (`/api/search/v1/results`) for discovery; the renderer
 * (`/api/renderer/v1/content/enhanced/current/title-N?part=&section=`) for a
 * section's heading on resolve and its text when read (server/fulltext.ts).
 * US government work: public domain.
 */

import { plainText, query, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkIdentifiers } from "../types";

const SEARCH = "https://www.ecfr.gov/api/search/v1/results";
export const ECFR_RENDERER = "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current";
const PAGE_SIZE = 20;

type Levels = Partial<Record<"title" | "subtitle" | "chapter" | "subchapter" | "part" | "subpart" | "subject_group" | "section" | "appendix", string | null>>;

export interface EcfrResult {
  type?: string;
  starts_on?: string;
  hierarchy?: Levels;
  hierarchy_headings?: Levels;
  headings?: Levels;
  full_text_excerpt?: string;
  removed?: boolean;
  reserved?: boolean;
}

interface EcfrPage {
  results?: EcfrResult[];
  meta?: { total_count?: number; total_pages?: number; current_page?: number };
}

const PATH_LEVELS = ["title", "chapter", "subchapter", "part", "subpart", "section"] as const;

export function ecfrSectionUrl(title: string, section: string): string {
  return `https://www.ecfr.gov/current/title-${title}/section-${section}`;
}

export function candidateFromEcfr(result: EcfrResult, rank?: number): WorkCandidate | null {
  const title = result.hierarchy?.title;
  const section = result.hierarchy?.section;
  if (!title || !section || result.type !== "Section" || result.removed) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "cfr", `${title} cfr ${section}`);
  const heading = result.headings?.section?.trim() ?? "";
  const path = PATH_LEVELS.map((level) => result.hierarchy_headings?.[level]?.trim()).filter((label): label is string => Boolean(label));
  return {
    source: "ecfr",
    rank,
    identifiers,
    type: "regulation",
    title: `${title} CFR § ${section}${heading ? ` — ${heading}` : ""}`,
    authors: [],
    year: null,
    venue: result.headings?.title ? `Title ${title}: ${result.headings.title}` : `Title ${title} CFR`,
    abstract: plainText(result.full_text_excerpt),
    license: "public-domain",
    landingUrl: ecfrSectionUrl(title, section),
    face: {
      jurisdiction: "United States (federal)",
      path,
      heading: heading || `§ ${section}`,
      asOf: result.starts_on,
    },
  };
}

/** The section's heading from the renderer's first <h4> ("§ 1026.19 Certain mortgage…"). */
export function ecfrHeading(html: string): string | null {
  const heading = html.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i)?.[1];
  return heading ? plainText(heading) : null;
}

export const ecfrAdapter: ResearchAdapter = {
  info: researchSource("ecfr")!,

  async search(input, ctx, cursor) {
    const text = input.text.trim();
    if (!text) return { candidates: [], total: 0, next: null };
    const page = Math.max(1, Number(cursor ?? 1) || 1);
    const result = await ctx.fetchJson<EcfrPage>(`${SEARCH}${query({ query: text, per_page: PAGE_SIZE, page })}`);
    const results = result?.results ?? [];
    return {
      candidates: results
        .map((entry, index) => candidateFromEcfr(entry, (page - 1) * PAGE_SIZE + index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: result?.meta?.total_count ?? null,
      next: result?.meta?.total_pages && page < result.meta.total_pages ? String(page + 1) : null,
    };
  },

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "cfr") return null;
    const [title, , section] = identifier.value.split(" ");
    if (!title || !section || !section.includes(".")) return null;
    const part = section.split(".")[0];
    const html = await ctx.fetchText(`${ECFR_RENDERER}/title-${title}${query({ part, section })}`);
    const heading = html ? ecfrHeading(html) : null;
    if (!heading) return null;
    const identifiers: WorkIdentifiers = {};
    addIdentifier(identifiers, "cfr", identifier.value);
    return {
      source: "ecfr",
      identifiers,
      type: "regulation",
      title: `${title} CFR ${heading}`,
      authors: [],
      venue: `Title ${title} CFR`,
      license: "public-domain",
      landingUrl: ecfrSectionUrl(title, section),
      face: { jurisdiction: "United States (federal)", path: [`Title ${title}`, `Part ${part}`, `§ ${section}`], heading: heading.replace(/^§\s*[\d.]+\s*/, "") || heading },
    };
  },
};
