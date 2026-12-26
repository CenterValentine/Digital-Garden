<!-- GENERATED FILE — DO NOT EDIT BY HAND.
     Regenerate: pnpm research:matrix
     CI guard:   pnpm research:matrix:check
     Source:     scripts/generate-research-source-matrix.ts -->

# Research Source Matrix

What each **built** research source does at runtime, derived from `lib/domain/research/sources.ts` and the adapter registry. The roadmap of every source considered (with value ratings) is `work-tracking/RESEARCH-READER-PLAN.md` §5.

## Sources

| Source | Roles | Access | Whose key | Rate limit | Resolves | Enriches | Default on |
|---|---|---|---|---|---|---|---|
| [OpenAlex](https://openalex.org) (`openalex`) | discover, resolve, enrich | key | app-or-user · `OPENALEX_API_KEY` | 10/1s | openalex, doi, pmid, pmcid | references, citedBy, related, copies, retraction | yes |
| [Semantic Scholar](https://www.semanticscholar.org) (`semantic-scholar`) | discover, resolve, enrich | key | app-or-user · `SEMANTIC_SCHOLAR_API_KEY` | 1/1s | s2, doi, arxiv, pmid, pmcid | references, citedBy, related, tldr, copies | yes |
| [Crossref](https://www.crossref.org) (`crossref`) | discover, resolve, enrich | email | app · `RESEARCH_CONTACT_EMAIL` | 10/1s | doi | retraction | yes |
| [Unpaywall](https://unpaywall.org) (`unpaywall`) | resolve | email | app · `RESEARCH_CONTACT_EMAIL` | 10/1s | doi | copies | yes |
| [Europe PMC](https://europepmc.org) (`europepmc`) | discover, resolve | free | none | 10/1s | pmid, pmcid, doi | copies | yes |
| [PubMed](https://pubmed.ncbi.nlm.nih.gov) (`pubmed`) | discover, resolve | free | app-or-user · `NCBI_API_KEY` | 3/1s | pmid | — | yes |
| [ClinicalTrials.gov](https://clinicaltrials.gov) (`clinicaltrials`) | discover, resolve | free | none | 5/1s | nct | — | yes |
| [bioRxiv / medRxiv](https://www.biorxiv.org) (`biorxiv`) | resolve | free | none | 2/1s | doi | copies | yes |
| [arXiv](https://arxiv.org) (`arxiv`) | discover, resolve | free | none | 1/3s | arxiv | copies | yes |
| [OpenReview](https://openreview.net) (`openreview`) | discover | free | none | 2/1s | — | copies | yes |
| [Hugging Face Papers](https://huggingface.co/papers) (`hf-papers`) | discover | free | none | 2/1s | — | — | yes |
| [CORE](https://core.ac.uk) (`core`) | discover | free | app-or-user · `CORE_API_KEY` | 1/2s | — | copies | no |
| [DOAJ](https://doaj.org) (`doaj`) | discover | free | none | 2/1s | — | — | no |
| [CourtListener](https://www.courtlistener.com) (`courtlistener`) | discover, resolve | free | app-or-user · `COURTLISTENER_API_KEY` | 2/1s | case, courtlistener | — | yes |
| [eCFR](https://www.ecfr.gov) (`ecfr`) | discover, resolve | free | none | 4/1s | cfr | — | yes |
| [Federal Register](https://www.federalregister.gov) (`federal-register`) | discover, resolve | free | none | 4/1s | fr | copies | yes |
| [Google Scholar](https://serpapi.com/google-scholar-api) (`google-scholar`) | discover | paid (≈ $0.01–0.015 a search on SerpAPI's paid plans; 100 free a month) | user | 1/1s | — | copies | no |

## Search facets honoured

A facet a source ignores is greyed for that source in the UI, never silently dropped.

| Source | Facets | Types returned |
|---|---|---|
| OpenAlex | yearFrom, yearTo, openAccess, type, field, author, venue, minCitations | article, preprint, book, chapter, dataset, thesis, report, review, other |
| Semantic Scholar | yearFrom, yearTo, openAccess, field, venue, minCitations | article, preprint, review, book, chapter, dataset, other |
| Crossref | yearFrom, yearTo, type, author, venue | article, book, chapter, dataset, report, thesis, preprint, other |
| Unpaywall | — | article, preprint, book, chapter, dataset, other |
| Europe PMC | yearFrom, yearTo, openAccess, type, author, venue | article, preprint, book, other |
| PubMed | yearFrom, yearTo, openAccess, author, venue | article, other |
| ClinicalTrials.gov | — | trial |
| bioRxiv / medRxiv | — | preprint |
| arXiv | yearFrom, yearTo, author | preprint |
| OpenReview | — | article, preprint |
| Hugging Face Papers | — | preprint |
| CORE | yearFrom, yearTo | article, preprint, thesis, report, other |
| DOAJ | — | article |
| CourtListener | yearFrom, yearTo | case |
| eCFR | — | regulation |
| Federal Register | yearFrom, yearTo | regulation, report |
| Google Scholar | yearFrom, yearTo, author | article, book, thesis, preprint, other |

## Scopes

| Scope | Pack | Status | Sources | Types | Field |
|---|---|---|---|---|---|
| Everything scholarly (`scholarly`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | — |
| Preprints (`preprints`) | core | available | arxiv, europepmc, openalex, semantic-scholar, core | preprint | — |
| Biomedicine & health (`biomedicine`) | biomedicine | available | europepmc, pubmed, clinicaltrials, openalex, semantic-scholar, core, doaj, google-scholar | — | biomedicine |
| Biology & agriculture (`biology`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | biology |
| Neuroscience & psychology (`neuroscience`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | neuroscience |
| Computer science & ML (`computer-science`) | cs-ml | available | arxiv, openreview, hf-papers, openalex, semantic-scholar, core, google-scholar | — | computer-science |
| Mathematics (`mathematics`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | mathematics |
| Physics & astronomy (`physics`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | physics |
| Chemistry & materials (`chemistry`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | chemistry |
| Engineering & energy (`engineering`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | engineering |
| Earth & environment (`earth`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | earth |
| Social sciences (`social`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | social |
| Economics & business (`economics`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | economics |
| Arts & humanities (`humanities`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | humanities |
| Education (`education`) | core | available | openalex, semantic-scholar, crossref, core, doaj, google-scholar | — | education |
| Law (US) (`law-us`) | law-us | available | courtlistener, ecfr, federal-register | — | law |
| My library (`library`) | core | available | your library | — | — |
| This folder (`folder`) | core | available | your library | — | — |

## Terms

- **OpenAlex:** Data CC0. Free daily allowance per key; verify current quota (plan §5.1).
- **Semantic Scholar:** API licence requires attribution; works without a key at a shared, lower limit.
- **Crossref:** Metadata is open; the contact email joins the polite pool (a project address, never the user's).
- **Unpaywall:** Free with a contact email; ~100k calls/day.
- **Europe PMC:** Free. Open-access articles read reflowed from its JATS full text.
- **PubMed:** Free; 3 requests/s without an NCBI key, 10/s with one. Sends `tool` and the project email per NCBI policy.
- **ClinicalTrials.gov:** US government data (API v2), public domain.
- **bioRxiv / medRxiv:** Free. Resolves 10.1101 DOIs only; keyword search reaches these preprints through Europe PMC (the bioRxiv API has none).
- **arXiv:** API guidance is one request every 3 seconds. Licences vary per paper, so copies are read on demand.
- **OpenReview:** Public search API; licences are per submission. Lookup by id sits behind a bot challenge for anonymous callers (verified 2026-10-20), so pasted OpenReview links open as links. DBLP-imported records are skipped (their licence is DBLP's, not the paper's).
- **Hugging Face Papers:** Public search API; every paper is an arXiv record. Papers with Code moved here in 2025.
- **CORE:** Works without a key at a low shared rate; a free key raises it. Off by default — turn it on in the source strip.
- **DOAJ:** Free API, CC0 metadata. Off by default (its articles are in OpenAlex too); on, it's a journal-quality signal.
- **CourtListener:** Free; search works without a key. A free token raises the limit and lets opinions be read here.
- **eCFR:** US government work, public domain. Sections read here as text, current as of eCFR's date.
- **Federal Register:** US government work, public domain: PDFs may be stored.
- **Google Scholar:** Google Scholar has no official API; SerpAPI is a paid third party. Runs only on your SerpAPI key, only when you turn it on for a search.

---

*Regenerated by `pnpm research:matrix`; `pnpm research:matrix:check` fails when this doc is stale or the catalog and adapters disagree.*
