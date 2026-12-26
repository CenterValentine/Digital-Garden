/**
 * Research source catalog (client-safe).
 *
 * Every adapter declares what it can do here, as data, so the UI can grey a
 * facet a source ignores, show a cost gate for paid sources, and so
 * `pnpm research:matrix` can generate RESEARCH-SOURCE-MATRIX.md from the same
 * truth (`research:matrix:check` keeps the doc and code in step — the pattern
 * of `ai:matrix`). The server registry (`server/registry.ts`) must have exactly
 * one adapter per entry; the check fails on drift either way.
 *
 * Only BUILT sources are listed. The plan's §5 registry is the roadmap.
 */

import type { IdentifierScheme, ResearchFacet, WorkType } from "./types";

/** RESEARCH-READER-PLAN.md §3 — the five adapter roles. */
export type ResearchRole = "discover" | "resolve" | "fetch" | "enrich" | "import";

export type SourceAccess = "free" | "key" | "email" | "paid";

/**
 * Whose key a call uses (§9.5). `app` — the deployment's key or contact email;
 * `app-or-user` — the app's, unless the user connected their own (which then
 * carries their own quota); `user` — only the user's (paid sources).
 */
export type KeyPolicy = "none" | "app" | "app-or-user" | "user";

export type EnrichmentKind = "references" | "citedBy" | "related" | "tldr" | "retraction" | "copies";

export interface ResearchSourceInfo {
  id: string;
  label: string;
  description: string;
  homepage: string;
  roles: ResearchRole[];
  access: SourceAccess;
  keyPolicy: KeyPolicy;
  /** Environment variable holding the app-level key or contact address, if any. */
  appKeyEnv?: string;
  /** Hosts its calls go to — the per-source rate cap is keyed by these. */
  hosts: string[];
  /** Shown in the source strip for paid sources ("~$0.01 / search"). */
  costNote?: string;
  /**
   * The source's own published limit. Enforced across every user of the
   * deployment (server/context.ts: a DB-backed window per source), and a
   * 429 backs off with Retry-After or exponential jitter (backoff.ts).
   */
  rateLimit: { requests: number; perSeconds: number };
  /** Facets honoured by `search`. */
  facets: ResearchFacet[];
  /** Identifier schemes `resolve` accepts. */
  resolves: IdentifierScheme[];
  /** Work types it returns. */
  types: WorkType[];
  enriches: EnrichmentKind[];
  /** Searched by default in its scopes (paid sources never are). */
  defaultOn: boolean;
  /** Terms the user or operator should know (attribution, non-commercial…). */
  terms: string;
}

export const RESEARCH_SOURCES: ResearchSourceInfo[] = [
  {
    id: "openalex",
    label: "OpenAlex",
    hosts: ["api.openalex.org"],
    description: "Open index of ~250M scholarly works, authors, venues and citations (CC0).",
    homepage: "https://openalex.org",
    roles: ["discover", "resolve", "enrich"],
    access: "key",
    keyPolicy: "app-or-user",
    appKeyEnv: "OPENALEX_API_KEY",
    rateLimit: { requests: 10, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "openAccess", "type", "field", "author", "venue", "minCitations"],
    resolves: ["openalex", "doi", "pmid", "pmcid"],
    types: ["article", "preprint", "book", "chapter", "dataset", "thesis", "report", "review", "other"],
    enriches: ["references", "citedBy", "related", "copies", "retraction"],
    defaultOn: true,
    terms: "Data CC0. Free daily allowance per key; verify current quota (plan §5.1).",
  },
  {
    id: "semantic-scholar",
    label: "Semantic Scholar",
    hosts: ["api.semanticscholar.org"],
    description: "Ai2's paper index: one-line TLDRs, recommendations and how papers cite each other.",
    homepage: "https://www.semanticscholar.org",
    roles: ["discover", "resolve", "enrich"],
    access: "key",
    keyPolicy: "app-or-user",
    appKeyEnv: "SEMANTIC_SCHOLAR_API_KEY",
    rateLimit: { requests: 1, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "openAccess", "field", "venue", "minCitations"],
    resolves: ["s2", "doi", "arxiv", "pmid", "pmcid"],
    types: ["article", "preprint", "review", "book", "chapter", "dataset", "other"],
    enriches: ["references", "citedBy", "related", "tldr", "copies"],
    defaultOn: true,
    terms: "API licence requires attribution; works without a key at a shared, lower limit.",
  },
  {
    id: "crossref",
    label: "Crossref",
    hosts: ["api.crossref.org"],
    description: "Authoritative DOI metadata, licences, funders and retraction / correction notices.",
    homepage: "https://www.crossref.org",
    roles: ["discover", "resolve", "enrich"],
    access: "email",
    keyPolicy: "app",
    appKeyEnv: "RESEARCH_CONTACT_EMAIL",
    rateLimit: { requests: 10, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "type", "author", "venue"],
    resolves: ["doi"],
    types: ["article", "book", "chapter", "dataset", "report", "thesis", "preprint", "other"],
    enriches: ["retraction"],
    defaultOn: true,
    terms: "Metadata is open; the contact email joins the polite pool (a project address, never the user's).",
  },
  {
    id: "unpaywall",
    label: "Unpaywall",
    hosts: ["api.unpaywall.org"],
    description: "Finds the legal open-access copy of a DOI, with its licence and version.",
    homepage: "https://unpaywall.org",
    roles: ["resolve"],
    access: "email",
    keyPolicy: "app",
    appKeyEnv: "RESEARCH_CONTACT_EMAIL",
    rateLimit: { requests: 10, perSeconds: 1 },
    facets: [],
    resolves: ["doi"],
    types: ["article", "preprint", "book", "chapter", "dataset", "other"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "Free with a contact email; ~100k calls/day.",
  },
  {
    id: "europepmc",
    label: "Europe PMC",
    hosts: ["www.ebi.ac.uk"],
    description: "Life-sciences literature: PubMed, PubMed Central full text and preprints, with open-access links.",
    homepage: "https://europepmc.org",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 10, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "openAccess", "type", "author", "venue"],
    resolves: ["pmid", "pmcid", "doi"],
    types: ["article", "preprint", "book", "other"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "Free. Open-access articles read reflowed from its JATS full text.",
  },
  {
    id: "pubmed",
    label: "PubMed",
    hosts: ["eutils.ncbi.nlm.nih.gov"],
    description: "The canonical biomedical index (NLM E-utilities), with MeSH-aware relevance.",
    homepage: "https://pubmed.ncbi.nlm.nih.gov",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "app-or-user",
    appKeyEnv: "NCBI_API_KEY",
    rateLimit: { requests: 3, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "openAccess", "author", "venue"],
    resolves: ["pmid"],
    types: ["article", "other"],
    enriches: [],
    defaultOn: true,
    terms: "Free; 3 requests/s without an NCBI key, 10/s with one. Sends `tool` and the project email per NCBI policy.",
  },
  {
    id: "clinicaltrials",
    label: "ClinicalTrials.gov",
    hosts: ["clinicaltrials.gov"],
    description: "Registered clinical trials: status, phase, conditions, enrollment and whether results are posted.",
    homepage: "https://clinicaltrials.gov",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 5, perSeconds: 1 },
    facets: [],
    resolves: ["nct"],
    types: ["trial"],
    enriches: [],
    defaultOn: true,
    terms: "US government data (API v2), public domain.",
  },
  {
    id: "biorxiv",
    label: "bioRxiv / medRxiv",
    hosts: ["api.biorxiv.org"],
    description: "Biology and medicine preprints, with the journal version they were published as.",
    homepage: "https://www.biorxiv.org",
    roles: ["resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 2, perSeconds: 1 },
    facets: [],
    resolves: ["doi"],
    types: ["preprint"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "Free. Resolves 10.1101 DOIs only; keyword search reaches these preprints through Europe PMC (the bioRxiv API has none).",
  },
  {
    id: "arxiv",
    label: "arXiv",
    hosts: ["export.arxiv.org"],
    description: "Preprints in physics, mathematics, computer science, statistics and more.",
    homepage: "https://arxiv.org",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 1, perSeconds: 3 },
    facets: ["yearFrom", "yearTo", "author"],
    resolves: ["arxiv"],
    types: ["preprint"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "API guidance is one request every 3 seconds. Licences vary per paper, so copies are read on demand.",
  },
  {
    id: "openreview",
    label: "OpenReview",
    hosts: ["api2.openreview.net"],
    description: "Machine-learning conference submissions (ICLR, NeurIPS, TMLR…) and their decisions.",
    homepage: "https://openreview.net",
    roles: ["discover"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 2, perSeconds: 1 },
    facets: [],
    resolves: [],
    types: ["article", "preprint"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "Public search API; licences are per submission. Lookup by id sits behind a bot challenge for anonymous callers (verified 2026-10-20), so pasted OpenReview links open as links. DBLP-imported records are skipped (their licence is DBLP's, not the paper's).",
  },
  {
    id: "hf-papers",
    label: "Hugging Face Papers",
    hosts: ["huggingface.co"],
    description: "ML papers the community is reading, with upvotes and an AI summary.",
    homepage: "https://huggingface.co/papers",
    roles: ["discover"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 2, perSeconds: 1 },
    facets: [],
    resolves: [],
    types: ["preprint"],
    enriches: [],
    defaultOn: true,
    terms: "Public search API; every paper is an arXiv record. Papers with Code moved here in 2025.",
  },
  {
    id: "core",
    label: "CORE",
    hosts: ["api.core.ac.uk"],
    description: "Open-access full texts aggregated from thousands of repositories (green OA the others miss).",
    homepage: "https://core.ac.uk",
    roles: ["discover"],
    access: "free",
    keyPolicy: "app-or-user",
    appKeyEnv: "CORE_API_KEY",
    rateLimit: { requests: 1, perSeconds: 2 },
    facets: ["yearFrom", "yearTo"],
    resolves: [],
    types: ["article", "preprint", "thesis", "report", "other"],
    enriches: ["copies"],
    defaultOn: false,
    terms: "Works without a key at a low shared rate; a free key raises it. Off by default — turn it on in the source strip.",
  },
  {
    id: "doaj",
    label: "DOAJ",
    hosts: ["doaj.org"],
    description: "Articles in vetted open-access journals (Directory of Open Access Journals).",
    homepage: "https://doaj.org",
    roles: ["discover"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 2, perSeconds: 1 },
    facets: [],
    resolves: [],
    types: ["article"],
    enriches: [],
    defaultOn: false,
    terms: "Free API, CC0 metadata. Off by default (its articles are in OpenAlex too); on, it's a journal-quality signal.",
  },
  {
    id: "courtlistener",
    label: "CourtListener",
    hosts: ["www.courtlistener.com"],
    description: "US case law from federal and state courts (Free Law Project), searchable by words or citation.",
    homepage: "https://www.courtlistener.com",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "app-or-user",
    appKeyEnv: "COURTLISTENER_API_KEY",
    rateLimit: { requests: 2, perSeconds: 1 },
    facets: ["yearFrom", "yearTo"],
    resolves: ["case", "courtlistener"],
    types: ["case"],
    enriches: [],
    defaultOn: true,
    terms: "Free; search works without a key. A free token raises the limit and lets opinions be read here.",
  },
  {
    id: "ecfr",
    label: "eCFR",
    hosts: ["www.ecfr.gov"],
    description: "The Code of Federal Regulations, current to the last business day.",
    homepage: "https://www.ecfr.gov",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 4, perSeconds: 1 },
    facets: [],
    resolves: ["cfr"],
    types: ["regulation"],
    enriches: [],
    defaultOn: true,
    terms: "US government work, public domain. Sections read here as text, current as of eCFR's date.",
  },
  {
    id: "federal-register",
    label: "Federal Register",
    hosts: ["www.federalregister.gov"],
    description: "Federal rules, proposed rules, notices and presidential documents — how regulations change.",
    homepage: "https://www.federalregister.gov",
    roles: ["discover", "resolve"],
    access: "free",
    keyPolicy: "none",
    rateLimit: { requests: 4, perSeconds: 1 },
    facets: ["yearFrom", "yearTo"],
    resolves: ["fr"],
    types: ["regulation", "report"],
    enriches: ["copies"],
    defaultOn: true,
    terms: "US government work, public domain: PDFs may be stored.",
  },
  {
    id: "google-scholar",
    label: "Google Scholar",
    hosts: ["serpapi.com"],
    description: "Google Scholar's ranking and coverage (theses, books, grey literature), through SerpAPI on your own key.",
    homepage: "https://serpapi.com/google-scholar-api",
    roles: ["discover"],
    access: "paid",
    keyPolicy: "user",
    costNote: "≈ $0.01–0.015 a search on SerpAPI's paid plans; 100 free a month",
    rateLimit: { requests: 1, perSeconds: 1 },
    facets: ["yearFrom", "yearTo", "author"],
    resolves: [],
    types: ["article", "book", "thesis", "preprint", "other"],
    enriches: ["copies"],
    defaultOn: false,
    terms: "Google Scholar has no official API; SerpAPI is a paid third party. Runs only on your SerpAPI key, only when you turn it on for a search.",
  },
];

/** The catalog source an outbound URL's host belongs to, for the per-source cap. */
export function sourceForHost(host: string): ResearchSourceInfo | undefined {
  return RESEARCH_SOURCES.find((source) => source.hosts.includes(host));
}

export function researchSource(id: string): ResearchSourceInfo | undefined {
  return RESEARCH_SOURCES.find((source) => source.id === id);
}
