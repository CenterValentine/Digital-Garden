/**
 * bioRxiv / medRxiv adapter — resolve-only (RESEARCH-READER-PLAN.md §5.1,
 * Biomedicine pack). The servers' API has no keyword search; Europe PMC
 * indexes these preprints for discovery. What this adds when a 10.1101 DOI is
 * resolved: the latest version, its licence, the category, and — the useful
 * part — the DOI of the journal version it was published as.
 *
 * API: https://api.biorxiv.org. Only 10.1101 DOIs are asked about, so a DOI
 * resolve elsewhere costs this source nothing.
 */

import { displayName, isoDateOf, isStorableLicense, normalizeLicense, plainText, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier, normalizeDoi } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://api.biorxiv.org/details";
const SERVERS = ["biorxiv", "medrxiv"] as const;

export interface BiorxivRecord {
  doi: string;
  title?: string;
  authors?: string;
  date?: string;
  version?: string;
  type?: string;
  license?: string;
  category?: string;
  abstract?: string;
  /** DOI of the journal version, or "NA". */
  published?: string;
  server?: string;
}

interface BiorxivDetails {
  collection?: BiorxivRecord[];
}

/** "Gordon, D. E.; Jang, G. M." → ["D. E. Gordon", "G. M. Jang"]. */
export function biorxivAuthors(value: string | undefined): string[] {
  return (value ?? "")
    .split(";")
    .map((name) => name.trim())
    .filter(Boolean)
    .map(displayName);
}

export function candidateFromBiorxiv(record: BiorxivRecord, server: (typeof SERVERS)[number]): WorkCandidate {
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "doi", record.doi);
  const license = normalizeLicense(record.license);
  const host = server === "medrxiv" ? "medRxiv" : "bioRxiv";
  const site = `https://www.${server}.org/content/${record.doi}v${record.version ?? "1"}`;
  const publishedAs = record.published && record.published !== "NA" ? normalizeDoi(record.published) : null;
  return {
    source: "biorxiv",
    identifiers,
    type: "preprint",
    title: plainText(record.title) ?? undefined,
    authors: biorxivAuthors(record.authors).map((name) => ({ name })),
    year: yearOf(record.date),
    venue: host,
    abstract: plainText(record.abstract),
    license,
    copies: [
      {
        url: `${site}.full.pdf`,
        format: "pdf",
        version: "submitted",
        license,
        host,
        source: "biorxiv",
        storable: isStorableLicense(license),
      },
    ],
    landingUrl: site,
    face: {
      server: host,
      version: record.version,
      published: isoDateOf(record.date),
      fields: record.category ? [record.category] : undefined,
      ...(publishedAs ? { publishedAs } : {}),
    },
  };
}

export const biorxivAdapter: ResearchAdapter = {
  info: researchSource("biorxiv")!,

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "doi" || !identifier.value.startsWith("10.1101/")) return null;
    for (const server of SERVERS) {
      const details = await ctx.fetchJson<BiorxivDetails>(`${BASE}/${server}/${identifier.value}`);
      const versions = details?.collection ?? [];
      if (!versions.length) continue;
      // Versions come oldest first; the latest is the one to read.
      const latest = versions.reduce((best, record) => (Number(record.version) > Number(best.version) ? record : best));
      return candidateFromBiorxiv(latest, server);
    }
    return null;
  },
};
