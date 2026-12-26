/**
 * Search scopes (client-safe).
 *
 * Users pick a scope, not a source (RESEARCH-READER-PLAN.md §2.2.2). A scope is
 * a named bundle of sources with default types and, for subject scopes, a
 * field (`fields.ts`) each adapter maps to its own classification. A domain
 * pack refines a subject scope with its own sources: Biomedicine adds Europe
 * PMC, PubMed and ClinicalTrials.gov; CS & ML adds arXiv, OpenReview and
 * Hugging Face Papers. The other subject scopes run on the core sources,
 * which classify every work anyway.
 *
 * Off-by-default sources (CORE, DOAJ) are listed where they belong and run
 * only when the user turns them on for a search.
 *
 * `status: "coming"` scopes show in the picker but don't search yet — Law
 * (US) is stubbed in V1.0 (plan §7.1): its identifiers still resolve to link
 * nodes through the identifier box.
 */

import { FIELD_GROUPS, RESEARCH_FIELDS, type ResearchFieldInfo } from "./fields";
import type { WorkType } from "./types";

export type { ResearchFieldInfo };
export type ResearchField = string;

export interface ResearchScope {
  id: string;
  label: string;
  description: string;
  /** Picker group. */
  group: "Everything" | (typeof FIELD_GROUPS)[number] | "Packs" | "Yours";
  /** null = core (always installed); otherwise the domain pack that adds it. */
  pack: string | null;
  status: "available" | "coming";
  /** Source ids searched in this scope (subject to each source's `defaultOn`). */
  sources: string[];
  /** Types the scope filters to by default; empty = all. */
  types: WorkType[];
  /** Subject field id (`fields.ts`) each adapter maps to its own vocabulary. */
  field?: ResearchField;
  /** Scopes over the user's own nodes instead of remote sources. */
  local?: boolean;
}

const CORE_SOURCES = ["openalex", "semantic-scholar", "crossref"];

/** A pack's sources, ahead of the core ones it still uses. */
const PACK_SOURCES: Record<string, string[]> = {
  biomedicine: ["europepmc", "pubmed", "clinicaltrials", "openalex", "semantic-scholar", "core", "doaj", "google-scholar"],
  "computer-science": ["arxiv", "openreview", "hf-papers", "openalex", "semantic-scholar", "core", "google-scholar"],
};

const subjectScopes: ResearchScope[] = RESEARCH_FIELDS.filter((field) => field.id !== "law").map((field) => ({
  id: field.id,
  label: field.label,
  description: `Works the indexes classify under ${field.label.toLowerCase()}.`,
  group: field.group,
  pack: field.id === "biomedicine" ? "biomedicine" : field.id === "computer-science" ? "cs-ml" : null,
  status: "available",
  sources: PACK_SOURCES[field.id] ?? [...CORE_SOURCES, "core", "doaj", "google-scholar"],
  types: [],
  field: field.id,
}));

export const RESEARCH_SCOPES: ResearchScope[] = [
  {
    id: "scholarly",
    label: "Everything scholarly",
    description: "Articles, preprints, books and data across the open scholarly indexes.",
    group: "Everything",
    pack: null,
    status: "available",
    sources: [...CORE_SOURCES, "core", "doaj", "google-scholar"],
    types: [],
  },
  {
    id: "preprints",
    label: "Preprints",
    description: "Recent work before (or without) peer review.",
    group: "Everything",
    pack: null,
    status: "available",
    sources: ["arxiv", "europepmc", "openalex", "semantic-scholar", "core"],
    types: ["preprint"],
  },
  ...subjectScopes,
  {
    id: "law-us",
    label: "Law (US)",
    description: "US case law, federal regulations and the Federal Register. Paste a citation (“410 U.S. 113”, “12 CFR 1026.19”) to go straight to it.",
    group: "Packs",
    pack: "law-us",
    status: "available",
    sources: ["courtlistener", "ecfr", "federal-register"],
    types: [],
    field: "law",
  },
  {
    id: "library",
    label: "My library",
    description: "Everything you've saved.",
    group: "Yours",
    pack: null,
    status: "available",
    sources: [],
    types: [],
    local: true,
  },
  {
    id: "folder",
    label: "This folder",
    description: "Works saved in the folder you opened Research from.",
    group: "Yours",
    pack: null,
    status: "available",
    sources: [],
    types: [],
    local: true,
  },
];

export const SCOPE_GROUPS: ResearchScope["group"][] = ["Everything", ...FIELD_GROUPS, "Packs", "Yours"];

export function researchScope(id: string): ResearchScope | undefined {
  return RESEARCH_SCOPES.find((scope) => scope.id === id);
}
