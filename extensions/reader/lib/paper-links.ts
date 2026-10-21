/**
 * Paste-to-cite (RESEARCH-READER-PLAN.md §7a "identifier link suggestions"):
 * after `[[`, a DOI, arXiv id, PubMed/PMC id or trial number offers the paper
 * itself. Picking it links the copy the user already has, or adds the paper
 * where the tree points (the same save as the Research tab's Add) and links
 * that — a citation in a note becomes a node in one step.
 *
 * Resolved once per identifier (the server's Work cache answers repeats);
 * plain words never reach the network.
 */

import type { LinkTargetCreation, LinkTargetCreator } from "@/lib/domain/content/link-anchor";
import { identifierKey, parseIdentifierQuery } from "@/lib/domain/research/identifiers";
import type { Work } from "@/lib/domain/research/types";
import { researchApi, type ResolveResult } from "./research-api";
import { addWorkToFolder, currentAddTarget } from "./use-research";

/** Schemes a citation is typed as. URLs and legal citations have their own paths. */
const CITABLE = new Set(["doi", "arxiv", "pmid", "pmcid", "nct"]);

const resolved = new Map<string, Promise<ResolveResult | null>>();

function resolveOnce(key: string, query: string): Promise<ResolveResult | null> {
  let pending = resolved.get(key);
  if (!pending) {
    // Quick: one authoritative source, for the item's title. Adding re-resolves in full.
    pending = researchApi.resolve(query, { quick: true }).catch(() => {
      resolved.delete(key);
      return null;
    });
    resolved.set(key, pending);
  }
  return pending;
}

function facts(work: Work): string {
  return [work.year, work.authors[0]?.name ? `${work.authors[0].name}${work.authors.length > 1 ? " et al." : ""}` : null, work.venue].filter(Boolean).join(" · ");
}

/** Keystrokes in a DOI each parse as a (shorter) DOI: look up only the one the user pauses on. */
const SETTLE_MS = 450;
let latestQuery = "";

export const paperLinkTargets: LinkTargetCreator = async (query) => {
  latestQuery = query;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  if (query !== latestQuery) return null;
  const identifiers = parseIdentifierQuery(query);
  const identifier = identifiers?.find((candidate) => CITABLE.has(candidate.scheme));
  // A DOI is parseable after "10.1234/x"; wait for a suffix worth a lookup.
  if (!identifier || (identifier.scheme === "doi" && identifier.value.split("/")[1]?.length < 4)) return null;
  const key = identifierKey(identifier);
  const result = await resolveOnce(key, query.trim());
  if (!result || result.kind !== "work" || !result.work) return null;
  const work = result.work;
  const saved = result.saved?.[0];
  const item: LinkTargetCreation = saved
    ? {
        key,
        title: work.title,
        detail: `In your library${saved.folderTitle ? ` (${saved.folderTitle})` : ""} — link it · ${facts(work)}`,
        create: async () => ({ id: saved.openId, title: work.title }),
      }
    : {
        key,
        title: work.title,
        detail: `Add paper to ${currentAddTarget().label} and link it · ${facts(work)}`,
        create: async () => {
          const added = await addWorkToFolder(work);
          // Its Work is cached as saved now: the next `[[` with this id links instead of adding.
          resolved.delete(key);
          return added ? { id: added.openId, title: added.title } : null;
        },
      };
  return [item];
};
