/**
 * Research service — what the routes and (later) the AI tools call. One layer,
 * two consumers (RESEARCH-READER-PLAN.md §8): the AI never gets a second,
 * weaker integration.
 */

import "server-only";
import { RESEARCH_ADAPTERS } from "../adapters";
import { federatedSearch, resolveWork, type FederationEvent, type SourceReport } from "../federate";
import { mergeCandidates } from "../merge";
import { researchScope } from "../scopes";
import type { ResearchQuery, Work, WorkIdentifier } from "../types";
import { readCachedWork, writeCachedWork } from "./cache";
import { researchContext } from "./context";

export class ResearchError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

export interface SearchRequest {
  ownerId: string;
  scopeId: string;
  query: ResearchQuery;
  /** Sources the user turned off or (for paid ones) on in the source strip. */
  include?: string[];
  exclude?: string[];
  cursors?: Record<string, string | null>;
  onEvent?: (event: FederationEvent) => void;
}

function returnsAnyOf(sourceTypes: string[], wanted: string[] | undefined): boolean {
  return !wanted?.length || wanted.some((type) => sourceTypes.includes(type));
}

export async function searchWorks(request: SearchRequest): Promise<{ works: Work[]; reports: SourceReport[] }> {
  const scope = researchScope(request.scopeId);
  if (!scope) throw new ResearchError(`Unknown scope "${request.scopeId}"`);
  if (scope.status !== "available") throw new ResearchError(`${scope.label} is coming soon`, 409);
  if (scope.local) throw new ResearchError("Library scopes search your own items, not remote sources");

  const wanted = new Set(scope.sources);
  for (const id of request.include ?? []) wanted.add(id);
  for (const id of request.exclude ?? []) wanted.delete(id);
  const adapters = RESEARCH_ADAPTERS.filter(
    (adapter) =>
      wanted.has(adapter.info.id) &&
      // Off-by-default and paid sources run only when the user turned them on for this search.
      (adapter.info.defaultOn || request.include?.includes(adapter.info.id)) &&
      // A source that can't return any of the wanted types isn't asked (trials in a preprint search).
      returnsAnyOf(adapter.info.types, request.query.types?.length ? request.query.types : scope.types)
  );

  const ctx = await researchContext(request.ownerId);
  const query: ResearchQuery = {
    ...request.query,
    types: request.query.types?.length ? request.query.types : scope.types,
    field: request.query.field ?? scope.field,
  };
  return federatedSearch({
    query,
    adapters,
    ctx,
    cursors: request.cursors,
    gate: (source) => ctx.gate(source),
    onEvent: request.onEvent,
  });
}

/** Resolve identifiers to a Work through the shared cache, then the sources. */
/** The one source that answers each scheme authoritatively and fast (quick resolves). */
const QUICK_SOURCE: Record<string, string> = {
  doi: "crossref",
  arxiv: "arxiv",
  pmid: "pubmed",
  pmcid: "europepmc",
  nct: "clinicaltrials",
};

export async function resolveIdentifiers(
  ownerId: string,
  identifiers: WorkIdentifier[],
  options: { fresh?: boolean; quick?: boolean } = {}
): Promise<{ work: Work | null; reports: SourceReport[]; cached: boolean }> {
  if (!identifiers.length) throw new ResearchError("Nothing to resolve");
  if (!options.fresh) {
    const cached = await readCachedWork(identifiers);
    if (cached) return { work: cached, reports: [], cached: true };
  }
  const ctx = await researchContext(ownerId);
  if (options.quick) {
    // A title for a menu item, not the Work of record: one authoritative
    // source, a short timeout, and never cached (a partial Work in the shared
    // cache would stand in for the full one).
    const adapters = RESEARCH_ADAPTERS.filter((adapter) => identifiers.some((identifier) => QUICK_SOURCE[identifier.scheme] === adapter.info.id));
    if (!adapters.length) return { work: null, reports: [], cached: false };
    const { work, reports } = await resolveWork({ identifiers, adapters, ctx, gate: (source) => ctx.gate(source), timeoutMs: 5_000 });
    return { work, reports, cached: false };
  }
  const { work, reports } = await resolveWork({
    identifiers,
    adapters: RESEARCH_ADAPTERS,
    ctx,
    gate: (source) => ctx.gate(source),
  });
  if (work) await writeCachedWork(work);
  return { work, reports, cached: false };
}

export type ConnectionKind = "references" | "citedBy" | "related";

export interface ConnectionsPage {
  works: Work[];
  source: string | null;
  next: string | null;
  total: number | null;
}

/**
 * A Work's references, citing works, or related works (RESEARCH-READER-PLAN
 * §5.4). Semantic Scholar first (citation contexts, recommendations), then
 * OpenAlex — the first source that answers with results wins, so a rate-
 * limited S2 falls through to OpenAlex instead of an empty list. `cursor`
 * pages within the source that answered (`source` comes back with it).
 */
export async function connectionsOf(
  ownerId: string,
  identifiers: WorkIdentifier[],
  kind: ConnectionKind,
  options: { cursor?: string | null; source?: string | null } = {}
): Promise<ConnectionsPage> {
  const { work } = await resolveIdentifiers(ownerId, identifiers);
  if (!work) throw new ResearchError("No source could describe that work", 404);
  const ctx = await researchContext(ownerId);
  const order = options.source ? [options.source] : ["semantic-scholar", "openalex"];
  let lastError: unknown = null;
  for (const sourceId of order) {
    const adapter = RESEARCH_ADAPTERS.find((candidate) => candidate.info.id === sourceId);
    const method = adapter?.[kind];
    if (!adapter || !method) continue;
    const blocked = await ctx.gate(sourceId);
    if (blocked) {
      lastError = new ResearchError(blocked, 429);
      continue;
    }
    try {
      const page = await method.call(adapter, work, ctx, options.cursor ?? null);
      if (!page.candidates.length && !options.source) continue;
      // Each candidate is its own Work (no cross-merging: two references are two works).
      const works = page.candidates
        .map((candidate) => mergeCandidates([candidate])[0])
        .filter((item): item is Work => Boolean(item));
      return { works, source: sourceId, next: page.next, total: page.total };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError instanceof Error ? lastError : new ResearchError("Connections are unavailable right now", 502);
  return { works: [], source: null, next: null, total: 0 };
}
