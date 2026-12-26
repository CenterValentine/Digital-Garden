/**
 * ClinicalTrials.gov adapter — registered trials as `trial` Works with their
 * own face: phase, status, conditions, interventions, enrollment, sponsor,
 * dates and whether results are posted (RESEARCH-READER-PLAN.md §5.1,
 * Biomedicine pack).
 *
 * API v2: https://clinicaltrials.gov/data-api/api. Paging is by `pageToken`;
 * `countTotal` asks for the hit count on the first page.
 */

import { isoDateOf, query, yearOf, type ResearchAdapter } from "../adapter";
import { addIdentifier } from "../identifiers";
import { researchSource } from "../sources";
import type { WorkCandidate, WorkIdentifiers } from "../types";

const BASE = "https://clinicaltrials.gov/api/v2";
const PAGE_SIZE = 25;

export interface CtgStudy {
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string; officialTitle?: string; organization?: { fullName?: string } };
    statusModule?: {
      overallStatus?: string;
      startDateStruct?: { date?: string };
      completionDateStruct?: { date?: string };
      primaryCompletionDateStruct?: { date?: string };
    };
    sponsorCollaboratorsModule?: { leadSponsor?: { name?: string } };
    descriptionModule?: { briefSummary?: string };
    conditionsModule?: { conditions?: string[]; keywords?: string[] };
    designModule?: { studyType?: string; phases?: string[]; enrollmentInfo?: { count?: number } };
    armsInterventionsModule?: { interventions?: Array<{ name?: string; type?: string }> };
    contactsLocationsModule?: { overallOfficials?: Array<{ name?: string }> };
  };
  hasResults?: boolean;
}

interface CtgPage {
  studies?: CtgStudy[];
  nextPageToken?: string;
  totalCount?: number;
}

/** "NOT_YET_RECRUITING" → "Not yet recruiting"; "PHASE2" → "Phase 2"; "EARLY_PHASE1" → "Early phase 1". */
export function ctgLabel(value: string): string {
  const text = value
    .replace(/^PHASE(\d)/, "PHASE $1")
    .replace(/_PHASE(\d)/, "_PHASE $1")
    .replace(/_/g, " ")
    .toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function candidateFromTrial(study: CtgStudy, rank?: number): WorkCandidate | null {
  const protocol = study.protocolSection;
  const nct = protocol?.identificationModule?.nctId;
  if (!nct) return null;
  const identifiers: WorkIdentifiers = {};
  addIdentifier(identifiers, "nct", nct);
  const status = protocol?.statusModule;
  const design = protocol?.designModule;
  const started = isoDateOf(status?.startDateStruct?.date);
  const phases = (design?.phases ?? []).filter((phase) => phase !== "NA");
  return {
    source: "clinicaltrials",
    rank,
    identifiers,
    type: "trial",
    title: protocol?.identificationModule?.briefTitle ?? protocol?.identificationModule?.officialTitle ?? nct,
    authors: (protocol?.contactsLocationsModule?.overallOfficials ?? [])
      .map((official) => ({ name: official.name?.trim() ?? "" }))
      .filter((author) => author.name),
    year: yearOf(started),
    venue: "ClinicalTrials.gov",
    abstract: protocol?.descriptionModule?.briefSummary?.trim() || null,
    landingUrl: `https://clinicaltrials.gov/study/${nct}`,
    face: {
      phase: phases.length ? phases.map(ctgLabel).join(" / ") : design?.studyType ? ctgLabel(design.studyType) : undefined,
      status: status?.overallStatus ? ctgLabel(status.overallStatus) : undefined,
      conditions: protocol?.conditionsModule?.conditions?.slice(0, 50),
      interventions: (protocol?.armsInterventionsModule?.interventions ?? [])
        .map((intervention) => intervention.name)
        .filter(Boolean)
        .slice(0, 50),
      enrollment: design?.enrollmentInfo?.count,
      sponsor: protocol?.sponsorCollaboratorsModule?.leadSponsor?.name ?? protocol?.identificationModule?.organization?.fullName,
      started,
      completed: isoDateOf(status?.completionDateStruct?.date ?? status?.primaryCompletionDateStruct?.date),
      hasResults: study.hasResults ?? false,
    },
  };
}

export const clinicalTrialsAdapter: ResearchAdapter = {
  info: researchSource("clinicaltrials")!,

  async search(input, ctx, cursor) {
    const terms = input.text.trim();
    if (!terms) return { candidates: [], total: 0, next: null };
    const page = await ctx.fetchJson<CtgPage>(
      `${BASE}/studies${query({
        "query.term": terms,
        pageSize: PAGE_SIZE,
        pageToken: cursor,
        countTotal: cursor ? null : true,
        sort: input.sort === "recent" ? "LastUpdatePostDate:desc" : null,
      })}`
    );
    const studies = page?.studies ?? [];
    return {
      candidates: studies
        .map((study, index) => candidateFromTrial(study, index))
        .filter((candidate): candidate is WorkCandidate => candidate !== null),
      total: page?.totalCount ?? null,
      next: page?.nextPageToken ?? null,
    };
  },

  async resolve(identifier, ctx) {
    if (identifier.scheme !== "nct") return null;
    const study = await ctx.fetchJson<CtgStudy>(`${BASE}/studies/${encodeURIComponent(identifier.value)}`);
    return study ? candidateFromTrial(study) : null;
  },
};
