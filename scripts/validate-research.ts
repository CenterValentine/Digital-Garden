/**
 * Research gate (RESEARCH-READER-PLAN.md). Runs with `pnpm research:check`
 * (tsx, no database, no network).
 *
 * Pins what every research surface stands on:
 *   - identifier parsing / normalization (the search box's jump-to-Work)
 *   - each adapter's mapping from its source's response shape to a candidate
 *   - merging across sources (field precedence, transitive identity, rank fusion)
 *   - federation (timeouts, errors, skips, streaming) and two-round resolve
 *   - per-type faces
 *
 * Fixtures are SYNTHETIC records shaped after each API's documented response
 * (identifiers are well-formed but invented). The research hosts aren't
 * reachable from the build sandbox; a live smoke against the real APIs is a
 * separate, manual step.
 */

import assert from "node:assert/strict";
import type { AdapterContext, ResearchAdapter } from "../lib/domain/research/adapter";
import { displayName, isoDateOf, isStorableLicense, licenseFromUrl, normalizeLicense } from "../lib/domain/research/adapter";
import { arxivAdapter, arxivSearchQuery, parseArxivFeed } from "../lib/domain/research/adapters/arxiv";
import { biorxivAdapter } from "../lib/domain/research/adapters/biorxiv";
import { clinicalTrialsAdapter, ctgLabel, type CtgStudy } from "../lib/domain/research/adapters/clinicaltrials";
import { coreAdapter, coreAuthors } from "../lib/domain/research/adapters/core";
import { candidateFromDoaj, doajText } from "../lib/domain/research/adapters/doaj";
import { candidateFromEuropePmc, europePmcAdapter, europePmcQuery, type EpmcResult } from "../lib/domain/research/adapters/europepmc";
import { hfPapersAdapter } from "../lib/domain/research/adapters/hf-papers";
import { candidateFromScholar, googleScholarAdapter, parseScholarSummary } from "../lib/domain/research/adapters/google-scholar";
import { candidateFromOpenReview, type OpenReviewNote } from "../lib/domain/research/adapters/openreview";
import { pubmedAdapter, pubmedTerm } from "../lib/domain/research/adapters/pubmed";
import { backoffDelay, parseRetryAfter } from "../lib/domain/research/backoff";
import { RESEARCH_ADAPTERS } from "../lib/domain/research/adapters";
import { candidateFromCrossref, crossrefAdapter, crossrefFilter, retractionOf, type CrossrefWork } from "../lib/domain/research/adapters/crossref";
import {
  abstractFromInvertedIndex,
  candidateFromOpenAlex,
  openAlexAdapter,
  openAlexFilter,
  type OpenAlexWork,
} from "../lib/domain/research/adapters/openalex";
import { candidateFromS2, s2SearchParams, semanticScholarAdapter, type S2Paper } from "../lib/domain/research/adapters/semantic-scholar";
import { candidateFromUnpaywall, unpaywallAdapter, type UnpaywallRecord } from "../lib/domain/research/adapters/unpaywall";
import { cleanFace } from "../lib/domain/research/faces";
import { candidateFromCsl, parseCitationFile, workFromCandidate } from "../lib/domain/research/import/csl";
import { locatorFromHypothesis, quoteOf, rowKeys } from "../lib/domain/research/import/hypothesis-map";
import { locatorFromZoteroAnnotation, workFromZoteroItem, zoteroColor, zoteroItemFor } from "../lib/domain/research/import/zotero-map";
import { arxivHtmlToSections, ecfrToSections, jatsToSections, opinionsToSections } from "../lib/domain/research/fulltext-convert";
import { candidateFromCourtListener, courtListenerAdapter } from "../lib/domain/research/adapters/courtlistener";
import { candidateFromEcfr, ecfrAdapter, ecfrHeading } from "../lib/domain/research/adapters/ecfr";
import { candidateFromFederalRegister } from "../lib/domain/research/adapters/federal-register";
import { federatedSearch, resolveWork, type FederationEvent } from "../lib/domain/research/federate";
import {
  formatCaseCitation,
  identifiersFrom,
  identifiersFromUrl,
  normalizeArxiv,
  normalizeDoi,
  normalizeIsbn,
  parseIdentifierQuery,
  sharesIdentifier,
  workKeyOf,
} from "../lib/domain/research/identifiers";
import { lexicalWeight, mergeCandidates, queryTerms } from "../lib/domain/research/merge";
import { RESEARCH_FIELDS } from "../lib/domain/research/fields";
import { activeFieldCount, applyFields, parseFieldedQuery, toResearchQuery } from "../lib/domain/research/query-syntax";
import { RESEARCH_SCOPES } from "../lib/domain/research/scopes";
import { judgePlainQueryAnswer, PLAIN_QUERY_SYSTEM_PROMPT } from "../lib/domain/research/plain-query";
import { askStage, earlierRunsLabel, finalizeAskReport, formatRunDuration, looksLikeQuestion, parseAskPlan, splitAskRuns } from "../lib/domain/research/ask-core";
import { judgeScreenAnswer } from "../lib/domain/research/screen-core";
import { chunkSections, rankPassages } from "../lib/domain/research/passages-core";
import { libraryLinks, openUrlQuery, proxiedUrl } from "../lib/domain/research/institution";
import { RESEARCH_SOURCES, sourceForHost } from "../lib/domain/research/sources";
import type { WorkCandidate } from "../lib/domain/research/types";

let checks = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}

// ── Synthetic fixtures (one paper, as each source describes it) ──────────

const DOI = "10.1371/journal.pone.0123456";
const PMID = "25000001";
const PMCID = "PMC4000001";
const S2_ID = "0123456789abcdef0123456789abcdef01234567";

const openAlexWork: OpenAlexWork = {
  id: "https://openalex.org/W2000000001",
  doi: `https://doi.org/${DOI.toUpperCase()}`,
  ids: {
    openalex: "https://openalex.org/W2000000001",
    doi: `https://doi.org/${DOI}`,
    pmid: `https://pubmed.ncbi.nlm.nih.gov/${PMID}`,
    pmcid: `https://www.ncbi.nlm.nih.gov/pmc/articles/${PMCID}`,
  },
  display_name: "Statin rechallenge after muscle symptoms: a randomized trial",
  publication_year: 2015,
  publication_date: "2015-04-09",
  type: "article",
  primary_location: {
    is_oa: true,
    landing_page_url: `https://doi.org/${DOI}`,
    pdf_url: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable",
    license: "cc-by",
    version: "publishedVersion",
    source: { display_name: "PLoS ONE", issn: ["1932-6203"], host_organization_name: "Public Library of Science", type: "journal" },
  },
  locations: [
    {
      is_oa: true,
      landing_page_url: `https://doi.org/${DOI}`,
      pdf_url: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable",
      license: "cc-by",
      version: "publishedVersion",
      source: { display_name: "PLoS ONE" },
    },
    { is_oa: false, landing_page_url: "https://example.org/paywalled", pdf_url: null, source: { display_name: "Mirror" } },
  ],
  authorships: [
    { author: { display_name: "Ada Example", orcid: "https://orcid.org/0000-0002-1825-0097" } },
    { author: { display_name: "Ben Sample" } },
    { author: null },
  ],
  cited_by_count: 42,
  referenced_works_count: 30,
  abstract_inverted_index: { Statins: [0], are: [1], widely: [2], used: [3], "drugs.": [4] },
  is_retracted: false,
  biblio: { volume: "10", issue: "4", first_page: "e0123456", last_page: "e0123456" },
  primary_topic: { display_name: "Statin therapy", field: { display_name: "Medicine" } },
};

const s2Paper: S2Paper = {
  paperId: S2_ID,
  externalIds: { DOI, PubMed: PMID, PubMedCentral: "4000001", CorpusId: 99 },
  url: `https://www.semanticscholar.org/paper/${S2_ID}`,
  title: "Statin Rechallenge After Muscle Symptoms: A Randomized Trial",
  abstract: "Statins are widely used drugs. Muscle symptoms are a common reason to stop them.",
  venue: "PLoS ONE",
  year: 2015,
  publicationDate: "2015-04-09",
  publicationTypes: ["JournalArticle"],
  journal: { name: "PLoS ONE", volume: "10" },
  authors: [{ name: "A. Example" }, { name: "B. Sample" }],
  citationCount: 40,
  referenceCount: 31,
  openAccessPdf: { url: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable", status: "GOLD", license: "CCBY" },
  tldr: { text: "Most patients tolerated a statin on rechallenge." },
  fieldsOfStudy: ["Medicine"],
};

const crossrefWork: CrossrefWork = {
  DOI: DOI.toUpperCase(),
  title: ["Statin rechallenge after muscle symptoms"],
  subtitle: ["a randomized trial"],
  author: [
    { given: "Ada", family: "Example", ORCID: "http://orcid.org/0000-0002-1825-0097" },
    { given: "Ben", family: "Sample" },
  ],
  issued: { "date-parts": [[2015, 4, 9]] },
  "container-title": ["PLOS ONE"],
  publisher: "Public Library of Science (PLoS)",
  type: "journal-article",
  volume: "10",
  issue: "4",
  page: "e0123456",
  ISSN: ["1932-6203"],
  license: [{ URL: "http://creativecommons.org/licenses/by/4.0/", "content-version": "vor" }],
  link: [{ URL: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable", "content-type": "application/pdf", "content-version": "vor" }],
  abstract: "<jats:p>Statins are <jats:italic>widely</jats:italic> used.</jats:p>",
  "is-referenced-by-count": 38,
  "references-count": 30,
  URL: `https://doi.org/${DOI}`,
  "updated-by": [
    { type: "correction", DOI: "10.1371/journal.pone.0999999", updated: { "date-parts": [[2016, 1, 2]] } },
  ],
};

const unpaywallRecord: UnpaywallRecord = {
  doi: DOI,
  title: "Statin rechallenge after muscle symptoms",
  year: 2015,
  journal_name: "PLOS ONE",
  is_oa: true,
  oa_status: "gold",
  best_oa_location: {
    url_for_pdf: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable",
    license: "cc-by",
    version: "publishedVersion",
    host_type: "publisher",
  },
  oa_locations: [
    {
      url_for_pdf: "https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0123456&type=printable",
      license: "cc-by",
      version: "publishedVersion",
      host_type: "publisher",
    },
    {
      url_for_pdf: `https://europepmc.org/articles/${PMCID}?pdf=render`,
      license: "cc-by",
      version: "publishedVersion",
      host_type: "repository",
      repository_institution: "Europe PMC",
    },
    { url_for_pdf: null, url_for_landing_page: "https://example.org/landing", host_type: "repository" },
  ],
};

/** A fixture context: routes URLs to canned JSON and records every call. */
function fixtureContext(
  routes: Array<[RegExp, unknown]>,
  credentials: Record<string, string | null> = { "contact-email": "research@example.org" }
): AdapterContext & { calls: Array<{ url: string; headers: Record<string, string> }> } {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  return {
    calls,
    async fetchJson<T>(url: string, options?: { headers?: Record<string, string> }) {
      calls.push({ url, headers: options?.headers ?? {} });
      for (const [pattern, body] of routes) {
        if (pattern.test(url)) return (body instanceof Error ? Promise.reject(body) : (body as T)) as T | null;
      }
      return null; // 404
    },
    async fetchText(url: string, options?: { headers?: Record<string, string> }) {
      calls.push({ url, headers: options?.headers ?? {} });
      for (const [pattern, body] of routes) {
        if (pattern.test(url)) return body instanceof Error ? Promise.reject(body) : String(body);
      }
      return null;
    },
    credential: (id) => credentials[id] ?? null,
  };
}

async function main() {
  console.log("research:check");

  // ── identifiers ──
  await check("DOI forms normalize to one key", () => {
    for (const raw of [
      "10.1038/NATURE12373",
      "https://doi.org/10.1038/nature12373",
      "doi:10.1038/nature12373.",
      "http://dx.doi.org/10.1038%2Fnature12373",
    ]) {
      assert.equal(normalizeDoi(raw), "10.1038/nature12373", raw);
    }
    // A ")" belongs to the DOI only when the DOI opened one.
    assert.equal(normalizeDoi("10.1002/(SICI)1097-4636(199709)36:3<345::AID-JBM6>3.0.CO;2-K)"), "10.1002/(sici)1097-4636(199709)36:3<345::aid-jbm6>3.0.co;2-k");
    assert.equal(normalizeDoi("not a doi"), null);
  });

  await check("arXiv ids drop versions; old-style ids keep their archive", () => {
    assert.equal(normalizeArxiv("arXiv:2401.01234v3"), "2401.01234");
    assert.equal(normalizeArxiv("https://arxiv.org/pdf/2401.01234v2.pdf"), "2401.01234");
    assert.equal(normalizeArxiv("hep-th/9901001v1"), "hep-th/9901001");
    assert.equal(normalizeArxiv("math.GT/0309136"), "math.gt/0309136");
  });

  await check("ISBN-10 converts to ISBN-13; bad checksums are refused", () => {
    assert.equal(normalizeIsbn("0-306-40615-2"), "9780306406157");
    assert.equal(normalizeIsbn("978-0-306-40615-7"), "9780306406157");
    assert.equal(normalizeIsbn("0-306-40615-3"), null);
  });

  await check("the search box recognizes whole-query identifiers", () => {
    const one = (text: string) => parseIdentifierQuery(text)?.map((id) => `${id.scheme}:${id.value}`);
    assert.deepEqual(one("10.1038/nature12373"), ["doi:10.1038/nature12373"]);
    assert.deepEqual(one("arXiv:2401.01234v2"), ["arxiv:2401.01234"]);
    assert.deepEqual(one("PMID: 25000001"), ["pmid:25000001"]);
    assert.deepEqual(one("pmc4000001"), ["pmcid:PMC4000001"]);
    assert.deepEqual(one("nct01234567"), ["nct:NCT01234567"]);
    assert.deepEqual(one("Roe v. Wade, 410 U.S. 113 (1973)"), ["case:410 us 113"]);
    assert.deepEqual(one("12 C.F.R. § 1026.19"), ["cfr:12 cfr 1026.19"]);
    assert.deepEqual(one("26 U.S.C. § 501(c)(3)"), ["usc:26 usc 501(c)(3)"]);
    assert.deepEqual(one("US 10,123,456 B2"), ["patent:US10123456B2"]);
    assert.equal(formatCaseCitation("410 us 113"), "410 U.S. 113");
    // Words are a search, not an identifier.
    assert.equal(parseIdentifierQuery("statin muscle symptoms"), null);
    assert.equal(parseIdentifierQuery("statins and 12 CFR rules"), null);
    assert.equal(parseIdentifierQuery("2024"), null);
  });

  await check("URLs carry their identifiers (and DOIs in publisher paths)", () => {
    const keys = (url: string) => identifiersFromUrl(url).map((id) => `${id.scheme}:${id.value}`);
    assert.deepEqual(keys("https://arxiv.org/abs/2401.01234v2"), ["arxiv:2401.01234", "url:https://arxiv.org/abs/2401.01234v2"]);
    assert.ok(keys("https://pubmed.ncbi.nlm.nih.gov/25000001/").includes("pmid:25000001"));
    assert.ok(keys("https://pmc.ncbi.nlm.nih.gov/articles/PMC4000001/").includes("pmcid:PMC4000001"));
    assert.ok(keys("https://onlinelibrary.wiley.com/doi/full/10.1002/abc.123").includes("doi:10.1002/abc.123"));
    assert.ok(keys("https://clinicaltrials.gov/study/NCT01234567").includes("nct:NCT01234567"));
    assert.ok(keys("https://www.ecfr.gov/current/title-12/chapter-X/part-1026/section-1026.19").includes("cfr:12 cfr 1026.19"));
    assert.ok(keys("https://www.courtlistener.com/opinion/108713/roe-v-wade/").includes("courtlistener:opinion/108713"));
  });

  await check("Work keys follow scheme precedence; URLs never merge Works", () => {
    assert.equal(workKeyOf({ url: ["https://x.org"], pmid: ["1"], doi: ["10.1/a"] }), "doi:10.1/a");
    assert.equal(workKeyOf({ s2: [S2_ID], arxiv: ["2401.01234"] }), "arxiv:2401.01234");
    assert.equal(sharesIdentifier({ url: ["https://x.org"] }, { url: ["https://x.org"] }), false);
    assert.equal(sharesIdentifier({ pmid: ["1"] }, { pmid: ["1"], doi: ["10.1/a"] }), true);
  });

  // ── licences ──
  await check("licences: CC-BY / CC0 / public domain are storable, others aren't", () => {
    assert.equal(licenseFromUrl("http://creativecommons.org/licenses/by-nc-nd/4.0/"), "cc-by-nc-nd");
    assert.equal(licenseFromUrl("https://creativecommons.org/publicdomain/zero/1.0/"), "cc0");
    assert.equal(isStorableLicense("cc-by"), true);
    assert.equal(isStorableLicense("cc-by-nc"), true); // personal storage is fine; publishing is gated separately (§9.7)
    assert.equal(isStorableLicense("publisher-specific-oa"), false);
    assert.equal(isStorableLicense(null), false);
    assert.equal(normalizeLicense("CCBYNCND"), "cc-by-nc-nd");
    assert.equal(normalizeLicense("cc_by_sa"), "cc-by-sa");
    assert.equal(normalizeLicense("CC0"), "cc0");
    assert.equal(normalizeLicense("other-oa"), null);
  });

  // ── adapters: response shape → candidate ──
  await check("OpenAlex: abstract rebuilt, ids normalized, only OA PDFs are copies", () => {
    assert.equal(abstractFromInvertedIndex(openAlexWork.abstract_inverted_index), "Statins are widely used drugs.");
    const candidate = candidateFromOpenAlex(openAlexWork, 0);
    assert.deepEqual(candidate.identifiers, {
      openalex: ["W2000000001"],
      doi: [DOI],
      pmid: [PMID],
      pmcid: [PMCID],
    });
    assert.equal(candidate.type, "article");
    assert.equal(candidate.copies?.length, 1);
    assert.equal(candidate.copies?.[0].storable, true);
    assert.equal(candidate.authors?.[0].orcid, "0000-0002-1825-0097");
    assert.equal(candidate.authors?.length, 2);
    assert.equal(candidate.face?.pages, "e0123456");
  });

  await check("OpenAlex: filters for years, OA, types and the pack fields", () => {
    assert.equal(
      openAlexFilter({ text: "x", yearFrom: 2018, openAccess: true, types: ["article", "preprint"], field: "biomedicine" }),
      "publication_year:2018-,is_oa:true,type:article|review|letter|preprint,primary_topic.field.id:27|13|24|30|29|35|36"
    );
    assert.equal(openAlexFilter({ text: "x" }), null);
  });

  await check("Semantic Scholar: PMC ids gain their prefix; TLDR kept; arXiv-only papers are preprints", () => {
    const candidate = candidateFromS2(s2Paper);
    assert.deepEqual(candidate.identifiers.pmcid, [PMCID]);
    assert.equal(candidate.tldr, "Most patients tolerated a statin on rechallenge.");
    assert.equal(candidate.copies?.[0].license, "cc-by"); // S2 spells it "CCBY"
    assert.equal(candidate.copies?.[0].storable, true);
    const preprint = candidateFromS2({ paperId: S2_ID, title: "A preprint", externalIds: { ArXiv: "2401.01234" }, publicationTypes: [] });
    assert.equal(preprint.type, "preprint");
    assert.deepEqual(s2SearchParams({ text: "q", yearFrom: 2020, field: "computer-science" }), {
      query: "q",
      year: "2020-",
      openAccessPdf: null,
      fieldsOfStudy: "Computer Science",
      venue: null,
      minCitationCount: null,
    });
  });

  await check("Crossref: title + subtitle, JATS stripped, VOR licence, most serious notice wins", () => {
    const candidate = candidateFromCrossref(crossrefWork);
    assert.equal(candidate.title, "Statin rechallenge after muscle symptoms: a randomized trial");
    assert.equal(candidate.abstract, "Statins are widely used.");
    assert.equal(candidate.license, "cc-by");
    assert.equal(candidate.copies?.length, 1);
    assert.equal(candidate.retraction?.status, "corrected");
    assert.equal(candidate.year, 2015);
    assert.equal(
      retractionOf([
        { type: "correction", DOI: "10.1/c" },
        { type: "retraction", DOI: "10.1/r", updated: { "date-parts": [[2020, 5]] } },
      ])?.status,
      "retracted"
    );
    // Crossref returns container titles HTML-escaped; they must read as text.
    assert.equal(
      candidateFromCrossref({ ...crossrefWork, "container-title": ["Medicine &amp; Science in Sports &amp; Exercise"] }).venue,
      "Medicine & Science in Sports & Exercise"
    );
    // Paywalled publisher PDFs are not copies.
    const closed = candidateFromCrossref({ ...crossrefWork, license: [{ URL: "https://www.elsevier.com/tdm/userlicense/1.0/", "content-version": "tdm" }] });
    assert.equal(closed.copies?.length, 0);
    assert.equal(crossrefFilter({ text: "x", yearFrom: 2018, types: ["preprint"] }), "from-pub-date:2018,type:posted-content");
  });

  await check("Unpaywall: every OA PDF is a copy; repositories named; work licence from the published version", () => {
    const candidate = candidateFromUnpaywall(unpaywallRecord);
    assert.equal(candidate.copies?.length, 2);
    assert.equal(candidate.copies?.[1].host, "Europe PMC");
    assert.equal(candidate.license, "cc-by");
  });

  // ── merge ──
  await check("four sources merge into one Work with field precedence", () => {
    const works = mergeCandidates([
      candidateFromOpenAlex(openAlexWork, 0),
      candidateFromS2(s2Paper, 0),
      candidateFromCrossref(crossrefWork, 0),
      candidateFromUnpaywall(unpaywallRecord),
    ]);
    assert.equal(works.length, 1);
    const work = works[0];
    assert.equal(work.key, `doi:${DOI}`);
    assert.deepEqual(work.provenance.sort(), ["crossref", "openalex", "semantic-scholar", "unpaywall"]);
    assert.equal(work.title, "Statin rechallenge after muscle symptoms: a randomized trial"); // Crossref
    assert.equal(work.abstract, "Statins are widely used drugs. Muscle symptoms are a common reason to stop them."); // S2
    assert.equal(work.tldr, "Most patients tolerated a statin on rechallenge.");
    assert.equal(work.citedByCount, 42); // OpenAlex
    assert.equal(work.license, "cc-by"); // Unpaywall
    assert.equal(work.retraction?.status, "corrected");
    // The same PDF from four sources is one copy, plus the repository copy.
    assert.equal(work.copies.length, 2);
    assert.deepEqual(work.identifiers.s2, [S2_ID]);
    assert.equal(work.face.volume, "10");
  });

  await check("identity is transitive across sources", () => {
    const works = mergeCandidates([
      { source: "a", identifiers: { doi: ["10.1/x"], pmid: ["5"] }, title: "X" },
      { source: "b", identifiers: { pmid: ["5"], arxiv: ["2401.00001"] }, title: "X" },
      { source: "c", identifiers: { arxiv: ["2401.00001"] }, title: "X" },
      { source: "d", identifiers: { doi: ["10.1/other"] }, title: "Other" },
    ]);
    assert.equal(works.length, 2);
  });

  await check("rank fusion floats Works several sources rank highly", () => {
    const candidates: WorkCandidate[] = [
      { source: "a", rank: 0, identifiers: { doi: ["10.1/solo"] }, title: "Solo top" },
      { source: "a", rank: 1, identifiers: { doi: ["10.1/both"] }, title: "Both" },
      { source: "b", rank: 0, identifiers: { doi: ["10.1/both"] }, title: "Both" },
    ];
    assert.deepEqual(
      mergeCandidates(candidates).map((work) => work.title),
      ["Both", "Solo top"]
    );
  });

  // ── faces ──
  await check("faces keep valid fields and drop the rest, per field", () => {
    assert.deepEqual(cleanFace("trial", { phase: "Phase 3", enrollment: -4, status: "", junk: 1, hasResults: true }), {
      phase: "Phase 3",
      hasResults: true,
    });
    assert.deepEqual(cleanFace("unknown-type", { a: 1 }), {});
    assert.deepEqual(cleanFace("statute", { path: ["Title 12", "Part 1026"], asOf: "2026-01" }), {
      path: ["Title 12", "Part 1026"],
      asOf: "2026-01",
    });
  });

  // ── federation ──
  await check("federated search streams merged results; timeouts, errors and gates are reported", async () => {
    const slow: ResearchAdapter = {
      info: { ...openAlexAdapter.info, id: "slow" },
      search: () => new Promise(() => undefined),
    };
    const broken: ResearchAdapter = {
      info: { ...openAlexAdapter.info, id: "broken" },
      search: () => Promise.reject(new Error("api.example answered 500")),
    };
    const paid: ResearchAdapter = {
      info: { ...openAlexAdapter.info, id: "paid" },
      search: () => Promise.reject(new Error("should not be called")),
    };
    const ctx = fixtureContext([
      [/api\.openalex\.org\/works\?/, { meta: { count: 1, next_cursor: "c2" }, results: [openAlexWork] }],
      [/semanticscholar\.org\/graph\/v1\/paper\/search/, { total: 1, next: 25, data: [s2Paper] }],
    ]);
    const events: FederationEvent[] = [];
    const result = await federatedSearch({
      query: { text: "statin rechallenge" },
      adapters: [openAlexAdapter, semanticScholarAdapter, slow, broken, paid],
      ctx,
      timeoutMs: 50,
      gate: (source) => (source === "paid" ? "Paid source — not enabled" : null),
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.works.length, 1);
    assert.deepEqual(result.works[0].provenance.sort(), ["openalex", "semantic-scholar"]);
    const status = Object.fromEntries(result.reports.map((report) => [report.source, report.status]));
    assert.deepEqual(status, { openalex: "ok", "semantic-scholar": "ok", slow: "timeout", broken: "error", paid: "skipped" });
    assert.equal(result.reports.find((report) => report.source === "openalex")?.next, "c2");
    assert.equal(events.filter((event) => event.type === "works").length, 2);
    // The S2 key goes in a header; OpenAlex's in the query.
    assert.ok(ctx.calls.some((call) => call.url.includes("api.openalex.org") && call.url.includes("mailto=research%40example.org")));
  });

  await check("resolve: arXiv → S2 learns the DOI → Crossref and Unpaywall answer in round two", async () => {
    const arxivPaper: S2Paper = { ...s2Paper, externalIds: { ...s2Paper.externalIds, ArXiv: "1501.00001" } };
    const ctx = fixtureContext([
      [/graph\/v1\/paper\/ARXIV:1501\.00001/, arxivPaper],
      [/api\.crossref\.org\/works\/10\.1371\/journal\.pone\.0123456/, { message: crossrefWork }],
      [/api\.unpaywall\.org\/v2\/10\.1371\/journal\.pone\.0123456/, unpaywallRecord],
      [/api\.openalex\.org\/works\/doi:10\.1371\/journal\.pone\.0123456/, openAlexWork],
    ]);
    const { work, reports } = await resolveWork({
      identifiers: [{ scheme: "arxiv", value: "1501.00001" }],
      adapters: RESEARCH_ADAPTERS,
      ctx,
    });
    assert.ok(work);
    assert.deepEqual(work.provenance.sort(), ["crossref", "openalex", "semantic-scholar", "unpaywall"]);
    assert.equal(work.identifiers.arxiv?.[0], "1501.00001");
    assert.ok(reports.every((report) => report.status === "ok"));
    // OpenAlex was asked with the raw DOI path, not an escaped one.
    assert.ok(ctx.calls.some((call) => call.url.includes("/works/doi:10.1371/journal.pone.0123456")));
  });

  await check("resolve: unknown identifiers give null; Unpaywall is skipped without a contact email", async () => {
    const ctx = fixtureContext([], {});
    const { work } = await resolveWork({ identifiers: [{ scheme: "doi", value: "10.1/none" }], adapters: RESEARCH_ADAPTERS, ctx });
    assert.equal(work, null);
    assert.ok(!ctx.calls.some((call) => call.url.includes("unpaywall")));
    const keyed = fixtureContext([[/graph\/v1\/paper\/DOI/, s2Paper]], { "semantic-scholar": "s2-key" });
    await semanticScholarAdapter.resolve!({ scheme: "doi", value: DOI }, keyed);
    assert.equal(keyed.calls[0].headers["x-api-key"], "s2-key");
    await crossrefAdapter.resolve!({ scheme: "pmid", value: "1" }, keyed); // not a DOI — no call
    await unpaywallAdapter.resolve!({ scheme: "doi", value: DOI }, keyed); // no email — no call
    assert.equal(keyed.calls.length, 1);
  });

  // ── fielded query syntax ──
  await check("fielded query: tokens parse out of the box and serialize back in a stable order", () => {
    const parsed = parseFieldedQuery('goat milk author:haenlein venue:"small ruminant" after:2015 cites>=50 type:article oa:yes sort:cited');
    assert.equal(parsed.text, "goat milk");
    assert.deepEqual(parsed.fields, {
      author: "haenlein",
      venue: "small ruminant",
      yearFrom: 2015,
      minCitations: 50,
      types: ["article"],
      openAccess: true,
      sort: "cited",
    });
    assert.equal(parseFieldedQuery("year:2010-2020 x").fields.yearTo, 2020);
    assert.equal(parseFieldedQuery("year:2010 x").fields.yearTo, 2010);
    assert.equal(parseFieldedQuery("before:1999 x").fields.yearTo, 1999);
    // A colon inside a title is not a token.
    assert.equal(parseFieldedQuery("Attention: a review").text, "Attention: a review");
    assert.equal(activeFieldCount(parsed.fields), 7);
    const toQuery = toResearchQuery("goat milk after:2015 cites>=50");
    assert.equal(toQuery.text, "goat milk");
    assert.equal(toQuery.minCitations, 50);
    assert.equal(toQuery.sort, "relevance");
  });

  await check("fielded query: the pane rewrites tokens in place; clearing a filter removes its token", () => {
    const text = "goat milk after:2015 oa:yes";
    const edited = applyFields(text, { yearTo: 2020, openAccess: undefined, author: "Haenlein G" });
    assert.equal(edited, 'goat milk author:"Haenlein G" year:2015-2020');
    assert.equal(applyFields(edited, { yearFrom: undefined, yearTo: undefined, author: undefined }), "goat milk");
    assert.equal(applyFields("", { openAccess: true, minCitations: 10 }), "oa:yes cites>=10");
  });

  await check("fields: every subject maps to real OpenAlex field ids and S2 fields of study", () => {
    for (const entry of RESEARCH_FIELDS) {
      assert.ok(entry.openalex.length && entry.openalex.every((id) => id >= 11 && id <= 36), entry.id);
      assert.ok(entry.s2.length, entry.id);
    }
    assert.equal(openAlexFilter({ text: "x", field: "physics" }), "primary_topic.field.id:31");
    assert.ok(openAlexFilter({ text: "x", venue: "Nature" })?.includes("primary_location.source.display_name.search:Nature"));
    assert.ok(openAlexFilter({ text: "x", minCitations: 50 })?.includes("cited_by_count:>49"));
    assert.equal(s2SearchParams({ text: "q", field: "earth", minCitations: 5 }).fieldsOfStudy, "Geology,Environmental Science,Geography");
    assert.equal(s2SearchParams({ text: "q", field: "earth", minCitations: 5 }).minCitationCount, "5");
    // Every subject scope names a field that exists.
    for (const scope of RESEARCH_SCOPES) {
      if (scope.field) assert.ok(RESEARCH_FIELDS.some((entry) => entry.id === scope.field), `${scope.id}: unknown field ${scope.field}`);
    }
  });

  // ── backoff (the sources ask for it; Semantic Scholar's terms say so) ──
  await check("backoff: Retry-After wins, else exponential with jitter, never past the budget", () => {
    assert.equal(parseRetryAfter("3"), 3000);
    assert.equal(parseRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT", Date.parse("Wed, 21 Oct 2026 07:27:30 GMT")), 30_000);
    assert.equal(parseRetryAfter("soon"), null);
    assert.equal(parseRetryAfter(null), null);
    const fixed = () => 1; // top of the jitter range
    assert.equal(backoffDelay(1, { elapsedMs: 0, budgetMs: 12_000, random: fixed }), 600);
    assert.equal(backoffDelay(2, { elapsedMs: 0, budgetMs: 12_000, random: fixed }), 1200);
    assert.equal(backoffDelay(3, { elapsedMs: 0, budgetMs: 12_000, random: fixed }), null, "two retries at most");
    assert.equal(backoffDelay(1, { elapsedMs: 0, budgetMs: 12_000, random: () => 0 }), 300, "full jitter halves at the low end");
    assert.equal(backoffDelay(1, { retryAfterMs: 2500, elapsedMs: 0, budgetMs: 12_000 }), 2500);
    assert.equal(backoffDelay(1, { retryAfterMs: 60_000, elapsedMs: 0, budgetMs: 12_000 }), null, "a long Retry-After overruns the budget");
    assert.equal(backoffDelay(1, { elapsedMs: 11_000, budgetMs: 12_000, random: fixed }), null, "no room left for the retry itself");
  });

  // ── reflowable full text (JATS / arXiv HTML → sections) ──
  await check("full text: JATS → sections (abstract, body secs, figures, refs anywhere, inline + MathML)", () => {
    const xml = `<?xml version="1.0"?><article xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:mml="http://www.w3.org/1998/Math/MathML">
      <front><article-meta><title-group><article-title>A Test Article</article-title></title-group>
        <abstract><p>We test <italic>things</italic>.</p></abstract></article-meta></front>
      <body><p>Lead paragraph.</p>
        <sec id="s1"><title>Methods</title><p>See <xref ref-type="bibr" rid="b1">1</xref> and <xref ref-type="fig" rid="f1">Fig 1</xref>.</p>
          <sec id="s1a"><title>Detail</title><p>Inline <inline-formula><mml:math><mml:mi>x</mml:mi></mml:math></inline-formula> math.</p></sec>
          <fig id="f1"><label>Figure 1</label><caption><p>A caption.</p></caption><graphic xlink:href="pone.g001"/></fig>
          <list list-type="order"><list-item><p>one</p></list-item></list>
        </sec>
        <sec id="rl"><title>References</title><ref-list><ref id="b1"><mixed-citation>Doe J. A paper. 2020. <pub-id pub-id-type="doi">10.1/x</pub-id></mixed-citation></ref></ref-list></sec>
      </body></article>`;
    const ft = jatsToSections(xml, "PMC1");
    assert.equal(ft.title, "A Test Article");
    assert.deepEqual(ft.sections.map((section) => section.id), ["abstract", "intro", "s1", "rl"]);
    const methods = ft.sections.find((section) => section.id === "s1")!.html;
    assert.ok(methods.includes('<sup><a href="#b1">1</a></sup>'), "bibr xref → superscript link");
    assert.ok(methods.includes('<h3>Detail</h3>'), "nested sec → h3");
    assert.ok(methods.includes("https://europepmc.org/articles/PMC1/bin/pone.g001.jpg"), "graphic → Europe PMC image");
    assert.ok(methods.includes("<figcaption><strong>Figure 1. </strong>"), "label + caption");
    assert.ok(/<math[^>]*>/.test(methods), "MathML kept");
    assert.ok(methods.includes("<ol><li>"), "ordered list");
    const refs = ft.sections.find((section) => section.id === "rl")!.html;
    assert.ok(refs.includes('<li id="b1">') && refs.includes("https://doi.org/10.1/x"), "ref-list inside the body → ol with DOI link");
    assert.ok(ft.sections.find((section) => section.id === "abstract")!.html.includes("<em>things</em>"));
  });

  await check("full text: arXiv HTML → sections with absolute asset URLs", () => {
    const html = `<html><head><title>T</title><script>alert(1)</script></head><body><article class="ltx_document">
      <h1 class="ltx_title ltx_title_document">Paper Title</h1>
      <div class="ltx_abstract"><p>Abstract text.</p></div>
      <section id="S1" class="ltx_section"><h2 class="ltx_title">1 Intro</h2><img src="2401.00001v2/x1.png"><a href="#bib.bib1">[1]</a><a href="/abs/2401.00002">x</a></section>
      <section id="bib" class="ltx_bibliography"><h2 class="ltx_title">References</h2><ul><li id="bib.bib1">Ref</li></ul></section>
    </article></body></html>`;
    const ft = arxivHtmlToSections(html, "https://arxiv.org/html/2401.00001");
    assert.equal(ft.title, "Paper Title");
    assert.deepEqual(ft.sections.map((section) => section.title), ["Abstract", "1 Intro", "References"]);
    const intro = ft.sections[1].html;
    assert.ok(intro.includes('src="https://arxiv.org/html/2401.00001v2/x1.png"'), intro);
    assert.ok(intro.includes('href="#bib.bib1"'), "in-paper links stay relative");
    assert.ok(intro.includes('href="https://arxiv.org/abs/2401.00002"'), "site links become absolute");
    assert.ok(!ft.sections.some((section) => section.html.includes("<script")), "scripts dropped");
  });

  // ── domain-pack sources (shapes from the live APIs, 2026-10-20) ──
  await check("Europe PMC: fielded query; OA copies; preprints are their own source", async () => {
    assert.equal(
      europePmcQuery({ text: "statin rechallenge", author: 'Bertin "B"', yearFrom: 2015, openAccess: true, types: ["article"] }),
      '(statin rechallenge) AND AUTH:"Bertin B" AND PUB_YEAR:[2015 TO 3000] AND OPEN_ACCESS:y AND NOT SRC:PPR'
    );
    assert.ok(europePmcQuery({ text: "x", types: ["preprint"] }).endsWith("SRC:PPR"));
    const med: EpmcResult = {
      id: "41692401", source: "MED", pmid: "41692401", pmcid: "PMC12906983", doi: "10.1111/FCP.70073",
      title: "Atorvastatin-Associated Liver Injury.", pubYear: "2026", license: "cc by", isOpenAccess: "Y", citedByCount: 1,
      authorList: { author: [{ firstName: "Blandine", lastName: "Bertin", fullName: "Bertin B", authorId: { type: "ORCID", value: "0000-0002-8655-3786" } }] },
      journalInfo: { volume: "40", issue: "2", printPublicationDate: "2026-03-01", journal: { title: "Fundamental & clinical pharmacology", issn: "0767-3981" } },
      abstractText: "<h4>Background</h4>Statin-induced liver injury…",
      fullTextUrlList: { fullTextUrl: [
        { availabilityCode: "S", documentStyle: "doi", site: "DOI", url: "https://doi.org/10.1111/fcp.70073" },
        { availabilityCode: "OA", documentStyle: "pdf", site: "Europe_PMC", url: "https://europepmc.org/articles/PMC12906983?pdf=render" },
        { availabilityCode: "OA", documentStyle: "pdf", site: "Unpaywall", url: "https://example.org/x.pdf" },
      ] },
    };
    const c = candidateFromEuropePmc(med);
    assert.deepEqual(c.identifiers, { doi: ["10.1111/fcp.70073"], pmid: ["41692401"], pmcid: ["PMC12906983"] });
    assert.equal(c.title, "Atorvastatin-Associated Liver Injury");
    assert.equal(c.license, "cc-by");
    assert.equal(c.abstract, "Background Statin-induced liver injury…");
    assert.deepEqual(c.copies!.map((copy) => [copy.host, copy.storable]), [["Europe PMC", true], ["Unpaywall", false]], "only Europe PMC's own copy is storable");
    assert.equal(c.authors![0].name, "Blandine Bertin");
    assert.equal(cleanFace("article", c.face).published, "2026-03-01");
    const ppr = candidateFromEuropePmc({ id: "PPR257131", source: "PPR", doi: "10.1101/2020.12.21.20248640", title: "Lineage", bookOrReportDetails: { publisher: "medRxiv" } });
    assert.equal(ppr.type, "preprint");
    assert.equal(ppr.venue, "medRxiv");
    assert.equal(ppr.identifiers.pmid, undefined, "a PPR id is not a PMID");
    const ctx = fixtureContext([[/europepmc\/webservices\/rest\/search/, { hitCount: 1, resultList: { result: [med] } }]]);
    const resolved = await europePmcAdapter.resolve!({ scheme: "doi", value: "10.1111/fcp.70073" }, ctx);
    assert.ok(resolved?.identifiers.pmcid, "DOI resolve teaches the PMCID (the reflow key)");
    assert.ok(decodeURIComponent(ctx.calls[0].url).includes('DOI:"10.1111/fcp.70073"'));
  });

  await check("PubMed: esearch order kept through esummary; ids from articleids; NCBI etiquette sent", async () => {
    assert.equal(pubmedTerm({ text: "statin", author: "Zhai P", yearFrom: 2020, openAccess: true }), '(statin) AND "Zhai P"[au] AND ("2020"[dp] : "3000"[dp]) AND free full text[sb]');
    const summary = (uid: string, title: string) => ({
      uid, title, pubdate: "2026 Jun 10", fulljournalname: "Medicina (Kaunas, Lithuania)",
      authors: [{ name: "Epelde F", authtype: "Author" }, { name: "Study Group", authtype: "CollectiveName" }],
      articleids: [{ idtype: "pubmed", value: uid }, { idtype: "doi", value: `10.3390/m${uid}` }, { idtype: "pmc", value: "PMC123" }],
    });
    const ctx = fixtureContext(
      [
        [/esearch\.fcgi/, { esearchresult: { count: "2", idlist: ["2", "1"] } }],
        [/esummary\.fcgi/, { result: { uids: ["1", "2"], "1": summary("1", "One."), "2": summary("2", "Two.") } }],
      ],
      { "contact-email": "research@example.org", pubmed: "ncbi-key" }
    );
    const page = await pubmedAdapter.search!({ text: "statin" }, ctx);
    assert.deepEqual(page.candidates.map((c) => c.title), ["Two", "One"], "relevance order is esearch's");
    assert.deepEqual(page.candidates[0].identifiers, { pmid: ["2"], doi: ["10.3390/m2"], pmcid: ["PMC123"] });
    assert.deepEqual(page.candidates[0].authors, [{ name: "Epelde F" }]);
    assert.equal(cleanFace("article", page.candidates[0].face).published, "2026-06-10");
    assert.ok(ctx.calls.every((call) => call.url.includes("tool=DigitalGarden") && call.url.includes("api_key=ncbi-key") && call.url.includes("email=research%40example.org")));
    assert.equal(page.next, null);
  });

  await check("ClinicalTrials.gov: a trial's face (phase, status, enrollment, results)", async () => {
    assert.equal(ctgLabel("NOT_YET_RECRUITING"), "Not yet recruiting");
    assert.equal(ctgLabel("PHASE2"), "Phase 2");
    assert.equal(ctgLabel("EARLY_PHASE1"), "Early phase 1");
    const study: CtgStudy = {
      protocolSection: {
        identificationModule: { nctId: "NCT07641257", briefTitle: "Icosapent Ethyl on Coronary Plaque" },
        statusModule: { overallStatus: "RECRUITING", startDateStruct: { date: "2026-05" }, completionDateStruct: { date: "2029-05-30" } },
        sponsorCollaboratorsModule: { leadSponsor: { name: "Ruijin Hospital" } },
        descriptionModule: { briefSummary: "Residual risk…" },
        conditionsModule: { conditions: ["Coronary Artery Disease"] },
        designModule: { studyType: "INTERVENTIONAL", phases: ["PHASE2", "PHASE3"], enrollmentInfo: { count: 420 } },
        armsInterventionsModule: { interventions: [{ name: "Icosapent ethyl" }] },
      },
      hasResults: false,
    };
    const ctx = fixtureContext([[/clinicaltrials\.gov\/api\/v2\/studies\/NCT07641257/, study]]);
    const c = await clinicalTrialsAdapter.resolve!({ scheme: "nct", value: "NCT07641257" }, ctx);
    assert.ok(c);
    assert.equal(c.type, "trial");
    assert.deepEqual(cleanFace("trial", c.face), {
      phase: "Phase 2 / Phase 3", status: "Recruiting", conditions: ["Coronary Artery Disease"], interventions: ["Icosapent ethyl"],
      enrollment: 420, sponsor: "Ruijin Hospital", started: "2026-05", completed: "2029-05-30", hasResults: false,
    });
    assert.equal(c.year, 2026);
  });

  await check("bioRxiv/medRxiv: only 10.1101 DOIs; falls through to medRxiv; latest version; journal DOI", async () => {
    const ctx = fixtureContext([
      [/details\/biorxiv\//, { collection: [] }],
      [/details\/medrxiv\//, { collection: [
        { doi: "10.1101/2020.12.21.20248640", title: "Lineage", authors: "Tegally, H.; Wilkinson, E.", date: "2020-12-22", version: "1", license: "cc_by_nd", published: "NA" },
        { doi: "10.1101/2020.12.21.20248640", title: "Lineage v2", authors: "Tegally, H.; Wilkinson, E.", date: "2021-01-02", version: "2", license: "cc_by", category: "epidemiology", published: "10.1038/s41586-021-03402-9" },
      ] }],
    ]);
    assert.equal(await biorxivAdapter.resolve!({ scheme: "doi", value: DOI }, ctx), null);
    assert.equal(ctx.calls.length, 0, "a non-10.1101 DOI costs no call");
    const c = await biorxivAdapter.resolve!({ scheme: "doi", value: "10.1101/2020.12.21.20248640" }, ctx);
    assert.ok(c);
    assert.equal(c.title, "Lineage v2");
    assert.equal(c.venue, "medRxiv");
    assert.deepEqual(c.authors!.map((a) => a.name), ["H. Tegally", "E. Wilkinson"]);
    assert.equal(cleanFace("preprint", c.face).publishedAs, "10.1038/s41586-021-03402-9");
    assert.equal(c.copies![0].url, "https://www.medrxiv.org/content/10.1101/2020.12.21.20248640v2.full.pdf");
    assert.equal(c.copies![0].storable, true);
  });

  await check("arXiv: Atom → candidates; versionless id; error entries dropped; numeric titles stay text", async () => {
    assert.equal(
      arxivSearchQuery({ text: 'neighborhood "dilated attention" AND x', author: "Hassani", yearFrom: 2022 }),
      'all:neighborhood AND all:"dilated attention" AND all:x AND au:"Hassani" AND submittedDate:[202201010000 TO 299912312359]'
    );
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom">
      <opensearch:totalResults>19218</opensearch:totalResults>
      <entry><id>http://arxiv.org/abs/2209.15001v3</id><title>Dilated Neighborhood
        Attention Transformer</title><summary> Transformers are… </summary><published>2022-09-29T17:57:08Z</published>
        <link href="https://arxiv.org/abs/2209.15001v3" rel="alternate" type="text/html"/>
        <category term="cs.CV" scheme="http://arxiv.org/schemas/atom"/><category term="cs.LG"/>
        <arxiv:doi>10.1109/CVPR.2023.00001</arxiv:doi>
        <author><name>Ali Hassani</name></author><author><name>Humphrey Shi</name></author></entry>
      <entry><id>http://arxiv.org/abs/1984.00001v1</id><title>1984</title><published>1999-01-01T00:00:00Z</published><author><name>A</name></author></entry>
      <entry><id>http://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title></entry>
    </feed>`;
    const { entries, total } = parseArxivFeed(xml);
    assert.equal(total, 19218);
    assert.equal(entries.length, 2, "the error entry is not a paper");
    const ctx = fixtureContext([[/export\.arxiv\.org\/api\/query/, xml]]);
    const page = await arxivAdapter.search!({ text: "dilated attention" }, ctx);
    const [first, second] = page.candidates;
    assert.equal(first.identifiers.arxiv?.[0], "2209.15001");
    assert.equal(first.title, "Dilated Neighborhood Attention Transformer");
    assert.deepEqual(cleanFace("preprint", first.face), { published: "2022-09-29", fields: ["cs.CV", "cs.LG"], server: "arXiv", version: "v3", publishedAs: "10.1109/cvpr.2023.00001" });
    assert.equal(first.copies![0].storable, false, "no licence in the feed → on demand");
    assert.equal(second.title, "1984");
    assert.equal(page.next, null, "a short page has no next");
  });

  await check("OpenReview: DBLP imports skipped; submissions are preprints; native PDF absolute", () => {
    const note = (overrides: Partial<OpenReviewNote>, venue: string): OpenReviewNote => ({
      id: "aBcDeFgH12", forum: "aBcDeFgH12", license: "CC BY 4.0", pdate: Date.UTC(2025, 4, 1),
      content: { title: { value: "Diffusion" }, authors: { value: ["A B"] }, venue: { value: venue }, pdf: { value: "/pdf/abc.pdf" } },
      ...overrides,
    });
    assert.equal(candidateFromOpenReview(note({ domain: "DBLP.org", license: "CC BY-SA 4.0" }, "NeurIPS 2024")), null);
    const poster = candidateFromOpenReview(note({ domain: "ICLR.cc/2026/Conference" }, "ICLR 2026 Poster"))!;
    assert.equal(poster.type, "article");
    assert.equal(poster.copies![0].url, "https://openreview.net/pdf/abc.pdf");
    assert.equal(poster.copies![0].storable, true);
    assert.equal(poster.landingUrl, "https://openreview.net/forum?id=aBcDeFgH12");
    assert.equal(poster.year, 2025);
    const submission = candidateFromOpenReview(note({ domain: "aclweb.org/ACL/ARR/2025/February" }, "ACL ARR 2025 February Submission"))!;
    assert.equal(submission.type, "preprint");
    assert.equal(submission.copies![0].version, "submitted");
    // Public articles list authors as objects (seen live 2026-10-20).
    const article = candidateFromOpenReview({ ...note({ domain: "OpenReview.net/Public_Article" }, "x"), content: { title: { value: "T" }, authors: { value: [{ fullname: "Yuhao Luo" }, "Plain Name"] } } })!;
    assert.deepEqual(article.authors, [{ name: "Yuhao Luo" }, { name: "Plain Name" }]);
  });

  await check("Hugging Face Papers: arXiv ids; More asks for a longer list and keeps the tail; AI summary not a TLDR", async () => {
    const hits = Array.from({ length: 50 }, (_, index) => ({
      paper: { id: `2006.${String(11239 + index)}`, title: `Paper ${index}`, summary: "s", publishedAt: "2020-06-19T17:24:44.000Z", authors: [{ name: "Jonathan Ho" }, { name: "x", hidden: true }], ai_summary: "machine-written" },
    }));
    const ctx = fixtureContext([[/huggingface\.co\/api\/papers\/search/, hits]]);
    const second = await hfPapersAdapter.search!({ text: "diffusion" }, ctx, "25");
    assert.equal(second.candidates[0].title, "Paper 25");
    assert.equal(second.candidates.length, 25);
    assert.ok(ctx.calls[0].url.includes("limit=50"));
    assert.equal(second.candidates[0].tldr, undefined);
    assert.deepEqual(second.candidates[0].authors, [{ name: "Jonathan Ho" }]);
  });

  await check("CORE: keyless trailing-slash search, Bearer when keyed; harvest duplicates folded; 0 citations = unknown", async () => {
    assert.deepEqual(coreAuthors([{ name: "Fahy, J." }, { name: "Fahy, J" }, { name: "Chinoy, H.; id_orcid" }, { name: "Chinoy, H" }]), ["J. Fahy", "H. Chinoy"]);
    const work = { id: 8657683, title: "Phenotype  standardization", doi: "10.1038/clpt.2014.121", downloadUrl: "https://core.ac.uk/download/30662970.pdf", citationCount: 0, yearPublished: 2014, documentType: "research article", dataProviders: [{ name: "Oxford University Research Archive" }] };
    const ctx = fixtureContext([[/api\.core\.ac\.uk\/v3\/search\/works\/\?/, { totalHits: 1, results: [work] }]], { core: "core-key" });
    const page = await coreAdapter.search!({ text: "statin", yearFrom: 2010 }, ctx);
    const [c] = page.candidates;
    assert.deepEqual(c.identifiers, { core: ["8657683"], doi: ["10.1038/clpt.2014.121"] });
    assert.equal(c.citedByCount, null);
    assert.equal(c.type, "article");
    assert.equal(c.copies![0].host, "Oxford University Research Archive");
    assert.equal(ctx.calls[0].headers.Authorization, "Bearer core-key");
    assert.ok(decodeURIComponent(ctx.calls[0].url).includes("yearPublished>=2010"));
    const anon = fixtureContext([], {});
    await coreAdapter.search!({ text: "statin" }, anon);
    assert.equal(anon.calls[0].headers.Authorization, undefined);
  });

  await check("DOAJ: query-string operators neutralized; DOI landing; per-article licence not assumed", () => {
    assert.equal(doajText('statin: "muscle" (rechallenge) / a-b'), "statin muscle rechallenge a b");
    const c = candidateFromDoaj({
      id: "0002538f",
      bibjson: {
        title: "Hepatic Fgf21", year: "2016", month: "9", start_page: "e0162024",
        identifier: [{ id: "1932-6203", type: "eissn" }, { id: "10.1371/journal.pone.0162024", type: "doi" }],
        journal: { title: "PLoS ONE", volume: "11", number: "9", publisher: "PLoS", issns: ["1932-6203"] },
        author: [{ name: "Panos Ziros" }], link: [{ type: "fulltext", url: "http://europepmc.org/articles/PMC5008788?pdf=render" }],
        subject: [{ term: "Medicine" }],
      },
    })!;
    assert.equal(c.landingUrl, "https://doi.org/10.1371/journal.pone.0162024");
    assert.equal(c.copies![0].format, "pdf");
    assert.equal(c.copies![0].storable, false);
    assert.equal(cleanFace("article", c.face).published, "2016-09");
  });

  await check("identifiers + helpers: OpenReview and CORE links; loose dates; family-first names", () => {
    const ids = (url: string) => identifiersFromUrl(url).filter((id) => id.scheme !== "url");
    assert.deepEqual(ids("https://openreview.net/forum?id=qpMTsfu7Cx&noteId=x"), [{ scheme: "openreview", value: "qpMTsfu7Cx" }]);
    assert.deepEqual(ids("https://core.ac.uk/works/8657683"), [{ scheme: "core", value: "8657683" }]);
    assert.deepEqual(ids("https://core.ac.uk/download/30662970.pdf"), [], "a download id is an output, not a work");
    assert.equal(isoDateOf("2026 Jun 10"), "2026-06-10");
    assert.equal(isoDateOf("2026 Mar"), "2026-03");
    assert.equal(isoDateOf("2020-03-22T00:00:00Z"), "2020-03-22");
    assert.equal(isoDateOf("2026-05"), "2026-05");
    assert.equal(isoDateOf("1999"), "1999");
    assert.equal(isoDateOf("Spring 2020"), undefined);
    assert.equal(displayName("Gordon, D. E."), "D. E. Gordon");
    assert.equal(displayName("Jonathan Ho"), "Jonathan Ho");
  });

  await check("every outbound call lands on a host its source claims (so the per-source cap applies)", async () => {
    const hosts = RESEARCH_SOURCES.flatMap((source) => source.hosts);
    assert.equal(new Set(hosts).size, hosts.length, "no host is claimed by two sources");
    const [work] = mergeCandidates([{ source: "x", identifiers: { doi: ["10.1101/2020.01.01.000001"], arxiv: ["2209.15001"], pmid: ["1"], s2: [S2_ID] }, title: "T" }]);
    for (const adapter of RESEARCH_ADAPTERS) {
      const ctx = fixtureContext([], { "contact-email": "research@example.org", "google-scholar": "serp-key" });
      await adapter.search?.({ text: "statin" }, ctx);
      for (const scheme of adapter.info.resolves) {
        const value = { doi: "10.1101/2020.01.01.000001", pmid: "1", pmcid: "PMC1", arxiv: "2209.15001", nct: "NCT00000001", openalex: "W1", s2: S2_ID }[scheme as string];
        if (value) await adapter.resolve?.({ scheme, value }, ctx);
      }
      await adapter.references?.(work, ctx).catch(() => null);
      assert.ok(ctx.calls.length > 0, `${adapter.info.id} made no call to check`);
      for (const call of ctx.calls) {
        const host = new URL(call.url).hostname;
        assert.equal(sourceForHost(host)?.id, adapter.info.id, `${adapter.info.id} called ${host}, which its catalog entry doesn't claim`);
      }
    }
  });

  // ── citation-file import ──
  await check("import: BibTeX, RIS and CSL-JSON parse to Works with identifiers and faces", () => {
    const bib = parseCitationFile(`@article{ioannidis2005,
      title = {Why Most Published Research Findings Are {False}},
      author = {Ioannidis, John P. A. and von Neumann, John},
      journal = {PLoS Medicine}, year = {2005}, volume = {2}, number = {8}, pages = {e124},
      doi = {10.1371/journal.pmed.0020124}, pmid = {16060722}
    }
    @misc{vaswani2017, title = {Attention Is All You Need}, author = {Vaswani, Ashish}, year = {2017},
      url = {https://arxiv.org/abs/1706.03762}, howpublished = {arXiv preprint}}
    @misc{empty, note = {no title here}}`);
    assert.equal(bib.format, "bibtex");
    assert.equal(bib.items.length, 3);
    const first = workFromCandidate(candidateFromCsl(bib.items[0], "import:bibtex")!)!;
    assert.equal(first.key, "doi:10.1371/journal.pmed.0020124");
    assert.deepEqual(first.identifiers.pmid, ["16060722"]);
    assert.equal(first.type, "article");
    assert.equal(first.venue, "PLoS Medicine");
    assert.deepEqual(first.authors.map((a) => a.name), ["John P. A. Ioannidis", "John von Neumann"]);
    assert.deepEqual(cleanFace("article", first.face), { volume: "2", issue: "8", pages: "e124", published: "2005", genre: "article-journal" });
    const second = workFromCandidate(candidateFromCsl(bib.items[1], "import:bibtex")!)!;
    assert.equal(second.identifiers.arxiv?.[0], "1706.03762", "arXiv id lifted from the URL");
    assert.equal(second.type, "preprint", "a @misc whose only home is arXiv is a preprint");
    assert.equal(candidateFromCsl(bib.items[2], "import:bibtex"), null, "no title → skipped");

    const ris = parseCitationFile("TY  - JOUR\nTI  - Statin rechallenge\nAU  - Bertin, Blandine\nPY  - 2026\nJO  - Fundam Clin Pharmacol\nDO  - 10.1111/fcp.70073\nER  - \n");
    assert.equal(ris.format, "ris");
    assert.equal(workFromCandidate(candidateFromCsl(ris.items[0], "import:ris")!)!.key, "doi:10.1111/fcp.70073");

    const csl = parseCitationFile(JSON.stringify([{ id: "x", type: "article", genre: "preprint", title: "Pre", DOI: "10.48550/arXiv.2209.15001", issued: { "date-parts": [[2022, 9, 29]] } }]));
    assert.equal(csl.format, "csl-json");
    const pre = workFromCandidate(candidateFromCsl(csl.items[0], "import:csl-json")!)!;
    assert.equal(pre.type, "preprint");
    assert.equal(pre.identifiers.arxiv?.[0], "2209.15001", "arXiv DOI → arXiv id");
    assert.equal(cleanFace("preprint", pre.face).published, "2022-09-29");

    assert.throws(() => parseCitationFile("just some words"), /BibTeX, RIS or CSL-JSON/);
    assert.throws(() => parseCitationFile("   "), /empty/);
  });

  await check("Zotero: items → Works (zotero id, Extra PMID, web-library link of last resort); annotations → page + quote", () => {
    const work = workFromZoteroItem(
      {
        key: "ABCD2345",
        version: 9,
        data: { key: "ABCD2345", itemType: "journalArticle", title: "Statins", collections: ["COLL0001"], extra: "PMID: 16060722\narXiv: 1706.03762" },
        csljson: { type: "article-journal", title: "Statins", DOI: "10.1371/journal.pmed.0020124", author: [{ given: "John", family: "Ioannidis" }] },
      },
      12345,
      "ada"
    )!;
    assert.equal(work.key, "doi:10.1371/journal.pmed.0020124");
    assert.deepEqual(work.identifiers.zotero, ["12345/ABCD2345"]);
    assert.deepEqual(work.identifiers.pmid, ["16060722"]);
    assert.deepEqual(work.identifiers.arxiv, ["1706.03762"]);
    const bare = workFromZoteroItem({ key: "BOOK0001", version: 1, data: { key: "BOOK0001", itemType: "book", title: "A Book" }, csljson: { type: "book", title: "A Book" } }, 12345, "ada")!;
    assert.equal(bare.landingUrl, "https://www.zotero.org/ada/items/BOOK0001", "no DOI or URL → the item in the web library");
    assert.equal(zoteroColor("#5fb236"), "green");
    assert.equal(zoteroColor("#ffd400"), "yellow");
    assert.deepEqual(
      locatorFromZoteroAnnotation({ key: "ANNO0001", itemType: "annotation", annotationType: "highlight", annotationText: "most findings are false", annotationPageLabel: "697", annotationPosition: '{"pageIndex":2,"rects":[[1,2,3,4]]}' }),
      { locations: { page: 2 }, text: { highlight: "most findings are false" }, label: "Page 697" }
    );
    assert.match(locatorFromZoteroAnnotation({ key: "ANNO0002", itemType: "annotation", annotationType: "image", annotationPosition: '{"pageIndex":0}' }).label ?? "", /image area/);
  });

  await check("Save to Zotero: type-specific fields, DOI/PMID in Extra where the type has no field", () => {
    const base = { key: "doi:10.1/x", title: "T", authors: [{ name: "Ada King Lovelace" }, { name: "Plato" }], year: 2020, venue: "J", abstract: null, tldr: null, copies: [], license: null, citedByCount: null, referenceCount: null, retraction: null, provenance: [], landingUrl: "https://doi.org/10.1/x" };
    const article = zoteroItemFor({ ...base, type: "article", identifiers: { doi: ["10.1/x"], pmid: ["5"] }, face: { volume: "2" } }, "COLL0001");
    assert.equal(article.itemType, "journalArticle");
    assert.equal(article.DOI, "10.1/x");
    assert.equal(article.volume, "2");
    assert.deepEqual(article.collections, ["COLL0001"]);
    assert.deepEqual(article.creators, [{ creatorType: "author", firstName: "Ada King", lastName: "Lovelace" }, { creatorType: "author", name: "Plato" }]);
    assert.equal(article.extra, "PMID: 5");
    const book = zoteroItemFor({ ...base, type: "book", identifiers: { doi: ["10.1/x"] }, face: {} }, null);
    assert.equal(book.DOI, undefined, "books have no DOI field");
    assert.equal(book.extra, "DOI: 10.1/x");
  });

  await check("Hypothesis: TextQuoteSelector → quote locator; the page's identifiers find the saved Work", () => {
    const row = {
      id: "h1", uri: "https://journals.plos.org/plosmedicine/article?id=10.1371/journal.pmed.0020124", updated: "2026-01-01T00:00:00Z", text: "key claim",
      target: [{ selector: [{ type: "RangeSelector" }, { type: "TextQuoteSelector", exact: "most claimed research findings are false", prefix: "that ", suffix: " for most" }] }],
    };
    assert.equal(quoteOf(row)?.exact, "most claimed research findings are false");
    assert.deepEqual(locatorFromHypothesis(row), { locations: {}, text: { before: "that ", highlight: "most claimed research findings are false", after: " for most" }, label: "Hypothesis" });
    assert.ok(rowKeys(row).includes("doi:10.1371/journal.pmed.0020124"), "DOI lifted from the page URL");
    assert.equal(quoteOf({ id: "h2", uri: "https://x.org", updated: "" }), null, "a page note has no quote");
  });

  await check("plain English → query: the judge keeps a searchable scope and the box's own grammar", () => {
    const good = judgePlainQueryAnswer('Sure! {"scope":"biomedicine","query":"statin myopathy OR \\"muscle symptoms\\" after:2020 type:trial sort:recent","note":"Trials since 2020."}');
    assert.ok(good);
    assert.equal(good.scope, "biomedicine");
    assert.ok(good.query.startsWith("statin myopathy OR"), good.query);
    assert.ok(good.query.includes("after:2020") && good.query.includes("type:trial") && good.query.includes("sort:recent"), good.query);
    // An unknown scope falls back; a local scope is never chosen; junk is refused.
    assert.equal(judgePlainQueryAnswer('{"scope":"library","query":"x y"}', "preprints")?.scope, "preprints");
    assert.equal(judgePlainQueryAnswer('{"scope":"nope","query":"goat milk"}')?.scope, "scholarly");
    assert.equal(judgePlainQueryAnswer("I can't help with that."), null);
    assert.equal(judgePlainQueryAnswer('{"scope":"scholarly","query":"   "}'), null);
    // The prompt names every searchable scope and the token grammar.
    for (const scope of RESEARCH_SCOPES.filter((option) => option.status === "available" && !option.local)) {
      assert.ok(PLAIN_QUERY_SYSTEM_PROMPT.includes(scope.id), scope.id);
    }
    assert.ok(PLAIN_QUERY_SYSTEM_PROMPT.includes("cites>=N"));
  });

  await check("your library: OpenURL 1.0 for articles and books; EZproxy prefixes; nothing without settings", () => {
    const article = mergeCandidates([{ source: "x", identifiers: { doi: ["10.1371/journal.pmed.0020124"], pmid: ["16060722"] }, title: "Why Most", type: "article", year: 2005, venue: "PLoS Medicine", authors: [{ name: "John P. A. Ioannidis" }], face: { volume: "2", issue: "8", pages: "e124–e130", issn: ["1549-1277"] } }])[0];
    const query = new URLSearchParams(openUrlQuery(article));
    assert.deepEqual(query.getAll("rft_id"), ["info:doi/10.1371/journal.pmed.0020124", "info:pmid/16060722"]);
    assert.equal(query.get("rft.genre"), "article");
    assert.equal(query.get("rft.atitle"), "Why Most");
    assert.equal(query.get("rft.jtitle"), "PLoS Medicine");
    assert.equal(query.get("rft.aulast"), "Ioannidis");
    assert.equal(query.get("rft.spage"), "e124");
    assert.equal(query.get("rft.epage"), "e130");
    const book = mergeCandidates([{ source: "x", identifiers: { isbn: ["9780141439518"] }, title: "Pride and Prejudice", type: "book" }])[0];
    const bookQuery = new URLSearchParams(openUrlQuery(book));
    assert.equal(bookQuery.get("rft.genre"), "book");
    assert.equal(bookQuery.get("rft.btitle"), "Pride and Prejudice");
    assert.equal(bookQuery.get("rft.isbn"), "9780141439518");
    assert.equal(proxiedUrl("https://ezproxy.u.edu/login?url=", "https://doi.org/10.1/x"), "https://ezproxy.u.edu/login?url=https://doi.org/10.1/x");
    assert.equal(proxiedUrl("https://ezproxy.u.edu/", "https://doi.org/10.1/x"), "https://ezproxy.u.edu/login?url=https://doi.org/10.1/x");
    const links = libraryLinks(article, { name: "State U", openUrl: "https://resolver.u.edu/openurl?sid=x", ezproxy: "https://ezproxy.u.edu/login?url=" });
    assert.deepEqual(links.map((link) => link.label), ["Find it at State U", "Open through State U's proxy"]);
    assert.ok(links[0].url.startsWith("https://resolver.u.edu/openurl?sid=x&url_ver="), "an existing query string is extended");
    assert.deepEqual(libraryLinks(article, null), []);
    assert.deepEqual(libraryLinks(article, { openUrl: "", ezproxy: "" }), []);
    assert.deepEqual(libraryLinks(article, { openUrl: "javascript:alert(1)", ezproxy: "http://plain.example/" }), [], "only https becomes a link");
  });

  await check("Google Scholar (SerpAPI): only on the user's key; summary parsed; DOI lifted from the link", async () => {
    assert.deepEqual(parseScholarSummary("JPA Ioannidis - PLoS medicine, 2005 - journals.plos.org"), { authors: ["JPA Ioannidis"], venue: "PLoS medicine", year: 2005 });
    assert.deepEqual(parseScholarSummary("A Vaswani, N Shazeer, N Parmar… - Advances in neural …, 2017 - proceedings.neurips.cc").year, 2017);
    const c = candidateFromScholar({
      title: "Why most published research findings are false",
      link: "https://journals.plos.org/plosmedicine/article?id=10.1371/journal.pmed.0020124",
      publication_info: { summary: "JPA Ioannidis - PLoS medicine, 2005 - journals.plos.org", authors: [{ name: "JPA Ioannidis" }] },
      resources: [{ title: "plos.org", file_format: "PDF", link: "https://journals.plos.org/x.pdf" }],
      inline_links: { cited_by: { total: 14000 } },
    })!;
    assert.equal(c.identifiers.doi?.[0], "10.1371/journal.pmed.0020124");
    assert.equal(c.citedByCount, 14000);
    assert.equal(c.copies?.[0].storable, false);
    const none = fixtureContext([], {});
    const page = await googleScholarAdapter.search!({ text: "statin" }, none);
    assert.equal(none.calls.length, 0, "no key → no paid call");
    assert.equal(page.candidates.length, 0);
    const keyed = fixtureContext([[/serpapi\.com\/search\.json/, { organic_results: [], search_information: { total_results: 0 } }]], { "google-scholar": "serp-key" });
    await googleScholarAdapter.search!({ text: "statin", yearFrom: 2015 }, keyed);
    assert.ok(keyed.calls[0].url.includes("engine=google_scholar") && keyed.calls[0].url.includes("as_ylo=2015") && keyed.calls[0].url.includes("api_key=serp-key"));
    const info = googleScholarAdapter.info;
    assert.equal(info.defaultOn, false, "a paid source is never on by default");
    assert.equal(info.keyPolicy, "user");
    assert.ok(info.costNote, "the strip shows what it costs");
  });

  // ── Law (US) pack ──
  await check("CourtListener: cases with every reporter citation; a pasted citation resolves by EXACT phrase", async () => {
    const roe = { caseName: "Roe v. Wade", court: "Supreme Court of the United States", dateFiled: "1973-01-22", docketNumber: "70-18", citation: ["35 L. Ed. 2d 147", "93 S. Ct. 705", "410 U.S. 113"], cluster_id: 108713, absolute_url: "/opinion/108713/roe-v-wade/", judge: "Blackmun", citeCount: 4000 };
    const c = candidateFromCourtListener(roe)!;
    assert.equal(c.type, "case");
    assert.deepEqual(c.identifiers.courtlistener, ["opinion/108713"]);
    assert.ok(c.identifiers.case?.includes("410 us 113"));
    assert.equal(c.landingUrl, "https://www.courtlistener.com/opinion/108713/roe-v-wade/");
    assert.deepEqual(cleanFace("case", c.face), { court: "Supreme Court of the United States", decided: "1973-01-22", docket: "70-18", citations: ["35 L. Ed. 2d 147", "93 S. Ct. 705", "410 U.S. 113"], judges: ["Blackmun"] });
    const ctx = fixtureContext([[/courtlistener\.com\/api\/rest\/v4\/search/, { count: 1, results: [roe] }]], { courtlistener: "cl-token" });
    const resolved = await courtListenerAdapter.resolve!({ scheme: "case", value: "410 us 113" }, ctx);
    assert.equal(resolved?.title, "Roe v. Wade");
    assert.equal(new URL(ctx.calls[0].url).searchParams.get("q"), 'citation:"410 U.S. 113"', "quoted, display form");
    assert.equal(ctx.calls[0].headers.Authorization, "Token cl-token");
  });

  await check("eCFR: sections with their hierarchy path; resolve reads the heading; text splits by top-level paragraph", async () => {
    const c = candidateFromEcfr({
      type: "Section", starts_on: "2024-12-31",
      hierarchy: { title: "12", chapter: "X", part: "1026", subpart: "C", section: "1026.19" },
      hierarchy_headings: { title: "Title 12", chapter: "Chapter X", part: "Part 1026", subpart: "Subpart C", section: "§ 1026.19" },
      headings: { title: "Banks and Banking", section: "Certain mortgage and variable-rate transactions." },
      full_text_excerpt: "the <strong>closing disclosure</strong>",
    })!;
    assert.deepEqual(c.identifiers.cfr, ["12 cfr 1026.19"]);
    assert.equal(c.landingUrl, "https://www.ecfr.gov/current/title-12/section-1026.19");
    assert.deepEqual(cleanFace("regulation", c.face).path, ["Title 12", "Chapter X", "Part 1026", "Subpart C", "§ 1026.19"]);
    assert.equal(candidateFromEcfr({ type: "Section", removed: true, hierarchy: { title: "1", section: "1.1" } }), null);
    const html = `<div class="section" id="1026.19"><h4>§ 1026.19 Certain mortgage and variable-rate transactions.</h4>
      <div id="p-1026.19(a)"><p data-title="1026.19(a)">(a) <em class="paragraph-heading">Mortgage transactions subject to RESPA</em> —</p></div>
      <div id="p-1026.19(b)"><p data-title="1026.19(b)">(b) <em class="paragraph-heading">Certain variable-rate transactions.</em></p></div>
      <div id="p-1026.19(e)"><p data-title="1026.19(e)">(e) <em class="paragraph-heading">Mortgage loans</em></p></div>
      <p class="citation">[78 FR 80110]</p></div>`;
    assert.equal(ecfrHeading(html), "§ 1026.19 Certain mortgage and variable-rate transactions.");
    const text = ecfrToSections(html, "12 CFR § 1026.19");
    assert.deepEqual(text.sections.map((section) => section.title), ["(a) Mortgage transactions subject to RESPA", "(b) Certain variable-rate transactions.", "(e) Mortgage loans", "Notes and history"]);
    const ctx = fixtureContext([[/ecfr\.gov\/api\/renderer/, html]]);
    const resolved = await ecfrAdapter.resolve!({ scheme: "cfr", value: "12 cfr 1026.19" }, ctx);
    assert.equal(resolved?.title, "12 CFR § 1026.19 Certain mortgage and variable-rate transactions.");
    assert.ok(ctx.calls[0].url.includes("title-12?part=1026&section=1026.19"));
  });

  await check("Federal Register: rules are regulations with stored PDFs (public domain); document links carry the fr id", () => {
    const rule = candidateFromFederalRegister({ title: "Truth in Lending (Regulation Z)", type: "Rule", document_number: "2025-22814", html_url: "https://www.federalregister.gov/documents/2025/12/15/2025-22814/truth-in-lending-regulation-z", pdf_url: "https://www.govinfo.gov/content/pkg/FR-2025-12-15/pdf/2025-22814.pdf", publication_date: "2025-12-15", agencies: [{ name: "Consumer Financial Protection Bureau" }] })!;
    assert.equal(rule.type, "regulation");
    assert.equal(rule.copies?.[0].storable, true);
    assert.deepEqual(rule.identifiers.fr, ["2025-22814"]);
    const notice = candidateFromFederalRegister({ title: "Meeting notice", type: "Notice", document_number: "2025-1", publication_date: "2025-01-02" })!;
    assert.equal(notice.type, "report");
    assert.deepEqual(identifiersFromUrl("https://www.federalregister.gov/documents/2025/12/15/2025-22814/truth-in-lending").find((id) => id.scheme === "fr"), { scheme: "fr", value: "2025-22814" });
  });

  await check("court opinions → one section per opinion, labelled; citation links made absolute", () => {
    const text = opinionsToSections("Roe v. Wade", [
      { type: "020lead", author: "Blackmun", html: '<p>Opinion text <a href="/opinion/1/x/">cite</a></p>' },
      { type: "040dissent", author: "Rehnquist", text: "I dissent. <script>" },
      { type: "030concurrence", html: "" },
    ]);
    assert.deepEqual(text.sections.map((section) => section.title), ["Opinion of the Court (Blackmun)", "Dissent (Rehnquist)"]);
    assert.ok(text.sections[0].html.includes('href="https://www.courtlistener.com/opinion/1/x/"'));
    assert.ok(text.sections[1].html.includes("&lt;script&gt;"), "plain text is escaped");
  });

  await check("fusion weighs a Work's own text: a source's weak match sits below full matches", () => {
    assert.deepEqual(queryTerms("Qualified immunity and the excessive force"), ["qualified", "immunity", "excessive", "force"]);
    assert.equal(lexicalWeight({ title: "Excessive force and qualified immunity", abstract: null, venue: null }, queryTerms("qualified immunity excessive force")), 1);
    assert.equal(lexicalWeight({ title: "Anything", abstract: null, venue: null }, []), 1, "no query, no weight");
    const works = mergeCandidates(
      [
        { source: "federal-register", rank: 0, identifiers: { fr: ["2025-1"] }, title: "Home Intravenous Immune Globulin Items" },
        { source: "courtlistener", rank: 1, identifiers: { courtlistener: ["opinion/1"] }, title: "Leonhardt v. Akron", abstract: "qualified immunity – excessive force" },
      ],
      { query: "qualified immunity excessive force" }
    );
    assert.equal(works[0].title, "Leonhardt v. Akron");
    // Without a query (identifier resolves), plain rank fusion.
    assert.equal(mergeCandidates([{ source: "a", rank: 0, identifiers: { doi: ["10.1/a"] }, title: "A" }, { source: "b", rank: 1, identifiers: { doi: ["10.1/b"] }, title: "B" }])[0].title, "A");
  });

  // ── V1.1: Ask, screening, Ask this folder ──
  await check("Ask: plans are clamped; citations must name a source read, and become links to saved Works", () => {
    assert.deepEqual(parseAskPlan('{"queries":["statin rechallenge tolerance","\\"statin\\" AND myopathy outcomes","x"]}', "q?"), ["statin rechallenge tolerance", "statin myopathy outcomes"]);
    assert.deepEqual(parseAskPlan("no json", "Do statins cause muscle pain?"), ["Do statins cause muscle pain"]);
    const sources = [
      { n: 1, key: "doi:10.1/a", title: "Trial A", contentId: "11111111-1111-4111-8111-111111111111", byline: "Smith 2020" },
      { n: 2, key: "doi:10.1/b", title: "Review [B]", byline: "Jones 2021" },
    ];
    const { markdown, cited } = finalizeAskReport("Statins rarely cause pain [1][7]. Reviews agree [2].\n\n## References\n1. junk", sources);
    assert.ok(markdown.includes("[[Trial A|1]]{#11111111-1111-4111-8111-111111111111}"), markdown);
    assert.ok(!markdown.includes("[7]"), "a number with no source is dropped");
    assert.ok(markdown.includes("[2]"), "an unsaved source stays a plain number");
    assert.ok(!/junk/.test(markdown), "the model's own reference list is replaced");
    assert.ok(markdown.includes("## Sources\n\n1. [[Trial A]]{#11111111-1111-4111-8111-111111111111} — Smith 2020\n2. Review [B] — Jones 2021"), markdown);
    assert.deepEqual(cited.map((source) => source.n), [1, 2]);
    assert.ok(looksLikeQuestion("Do statins cause muscle symptoms in older adults?"));
    assert.ok(looksLikeQuestion("how does retrieval augmentation reduce hallucination"));
    assert.ok(!looksLikeQuestion("statin myopathy"));
    assert.ok(!looksLikeQuestion("what author:smith after:2015"), "fielded queries are searches");
  });

  await check("screening: verdicts keyed by Work; unknown entries dropped; unjudged items are 'maybe'", () => {
    const items = [{ key: "a", title: "A" }, { key: "b", title: "B" }, { key: "c", title: "C" }];
    const verdicts = judgeScreenAnswer('{"verdicts":[{"n":1,"verdict":"include","reason":"RCT in adults"},{"n":2,"verdict":"nope"},{"n":9,"verdict":"exclude"}]}', items);
    assert.deepEqual(verdicts.a, { verdict: "include", reason: "RCT in adults" });
    assert.equal(verdicts.b.verdict, "maybe");
    assert.equal(verdicts.c.verdict, "maybe");
    assert.equal(Object.keys(verdicts).length, 3);
  });

  await check("Ask this folder: sections chunk on paragraphs; BM25 ranks the passage that answers", () => {
    const chunks = chunkSections([
      { title: "Methods", text: "We randomized 200 adults.\nStatin dose was 40 mg." },
      { title: "Results", text: `${"Filler sentence about nothing in particular. ".repeat(40)}\nMuscle symptoms occurred in 4% on statin and 4% on placebo during rechallenge.` },
    ], 400);
    assert.ok(chunks.length >= 3 && chunks.every((chunk) => chunk.text.length <= 700), JSON.stringify(chunks.map((c) => c.text.length)));
    const ranked = rankPassages("muscle symptoms during statin rechallenge", chunks.map((chunk, ordinal) => ({ ...chunk, ordinal, contentId: "x" })), 3);
    assert.match(ranked[0].text, /Muscle symptoms occurred/);
    assert.deepEqual(rankPassages("", chunks), []);
  });

  // ── catalog consistency ──
  await check("Ask progress: the last server step decides the stage and the caption", () => {
    const at = (label: string, detail?: string) => askStage([{ label: "Queued" }, { label, detail }]);
    assert.deepEqual(askStage([]), { index: -1, fraction: null, caption: "Starting" });
    assert.equal(at("Planning searches").index, 0);
    const search = at("Searching (2/4)", "statin myopathy");
    assert.deepEqual([search.index, search.fraction, search.caption], [1, 0.5, "Searching 2 of 4 — statin myopathy"]);
    assert.equal(at("Reading 8 sources", "A · B").index, 2);
    assert.equal(at("Writing the brief").index, 3);
    assert.equal(at("Saving the brief and its sources").index, 3);
    assert.equal(at("Done").index, 4);
    // A step the UI has never heard of must not break the bar.
    assert.deepEqual(at("Reticulating splines"), { index: -1, fraction: null, caption: "Reticulating splines" });
    assert.equal(formatRunDuration(34_400), "34 s");
    assert.equal(formatRunDuration(125_000), "2 min 5 s");
    assert.equal(formatRunDuration(120_000), "2 min");
  });

  await check("Ask history: running and the newest finished run get cards; older finished runs collapse", () => {
    const run = (id: string, status: string) => ({ id, status });
    const list = [run("r1", "running"), run("d1", "done"), run("f1", "failed"), run("d2", "done"), run("c1", "cancelled")];
    const split = splitAskRuns(list, []);
    assert.deepEqual(split.active.map((r) => r.id), ["r1"]);
    assert.equal(split.latest?.id, "d1");
    assert.deepEqual(split.earlier.map((r) => r.id), ["f1", "d2", "c1"]);
    // Dismissing the newest promotes the next one; dismissing a running run is ignored by the rule only if not listed.
    const after = splitAskRuns(list, ["d1", "f1"]);
    assert.equal(after.latest?.id, "d2");
    assert.deepEqual(after.earlier.map((r) => r.id), ["c1"]);
    // One finished run → no summary row at all.
    assert.deepEqual(splitAskRuns([run("d1", "done")], []).earlier, []);
    assert.deepEqual(splitAskRuns([], []), { active: [], latest: null, earlier: [] });
    assert.equal(earlierRunsLabel([run("a", "done")]), "1 earlier brief");
    assert.equal(earlierRunsLabel([run("a", "done"), run("b", "done"), run("c", "done")]), "3 earlier briefs");
    assert.equal(earlierRunsLabel([run("a", "done"), run("b", "failed")]), "2 earlier runs");
  });

  await check("catalog: one adapter per source; scopes name only known sources", () => {
    assert.deepEqual(
      RESEARCH_ADAPTERS.map((adapter) => adapter.info.id).sort(),
      RESEARCH_SOURCES.map((source) => source.id).sort()
    );
    for (const adapter of RESEARCH_ADAPTERS) {
      assert.equal(Boolean(adapter.search), adapter.info.roles.includes("discover"), `${adapter.info.id}: discover ⇔ search`);
      assert.equal(Boolean(adapter.resolve), adapter.info.roles.includes("resolve"), `${adapter.info.id}: resolve ⇔ resolve`);
    }
    const known = new Set(RESEARCH_SOURCES.map((source) => source.id));
    for (const scope of RESEARCH_SCOPES) {
      for (const source of scope.sources) assert.ok(known.has(source), `${scope.id} names unknown source ${source}`);
    }
    assert.deepEqual(identifiersFrom([{ scheme: "doi", value: "a" }, { scheme: "doi", value: "a" }]), { doi: ["a"] });
  });

  console.log(`research:check passed (${checks} checks)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
