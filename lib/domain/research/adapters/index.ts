/**
 * Every built research adapter. `research:matrix:check` asserts this list and
 * `RESEARCH_SOURCES` name exactly the same sources.
 */

import type { ResearchAdapter } from "../adapter";
import { arxivAdapter } from "./arxiv";
import { biorxivAdapter } from "./biorxiv";
import { clinicalTrialsAdapter } from "./clinicaltrials";
import { coreAdapter } from "./core";
import { courtListenerAdapter } from "./courtlistener";
import { crossrefAdapter } from "./crossref";
import { doajAdapter } from "./doaj";
import { ecfrAdapter } from "./ecfr";
import { europePmcAdapter } from "./europepmc";
import { federalRegisterAdapter } from "./federal-register";
import { googleScholarAdapter } from "./google-scholar";
import { hfPapersAdapter } from "./hf-papers";
import { openAlexAdapter } from "./openalex";
import { openReviewAdapter } from "./openreview";
import { pubmedAdapter } from "./pubmed";
import { semanticScholarAdapter } from "./semantic-scholar";
import { unpaywallAdapter } from "./unpaywall";

export const RESEARCH_ADAPTERS: ResearchAdapter[] = [
  openAlexAdapter,
  semanticScholarAdapter,
  crossrefAdapter,
  unpaywallAdapter,
  europePmcAdapter,
  pubmedAdapter,
  clinicalTrialsAdapter,
  biorxivAdapter,
  arxivAdapter,
  openReviewAdapter,
  hfPapersAdapter,
  coreAdapter,
  doajAdapter,
  googleScholarAdapter,
  courtListenerAdapter,
  ecfrAdapter,
  federalRegisterAdapter,
];

export function researchAdapter(id: string): ResearchAdapter | undefined {
  return RESEARCH_ADAPTERS.find((adapter) => adapter.info.id === id);
}
