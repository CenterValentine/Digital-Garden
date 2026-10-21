/**
 * Following (RESEARCH-READER-PLAN.md §2.3 "new since"): a saved search, or a
 * saved Work's citations, checked for what's new since the user last looked.
 * Checked when opened (and by a daily cron as the backstop — the sources
 * have no webhooks); what's new is kept until the user marks it seen.
 *
 * A followed search is a node in the tree (an external link to the same
 * search at OpenAlex, `resourceType: "research-query"`), so it lives where
 * the user files it; a followed Work's citations hang off the Work's node.
 */

import "server-only";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { resolveFolderTarget } from "@/lib/domain/reader/server/library";
import { toResearchQuery } from "../query-syntax";
import { researchScope } from "../scopes";
import type { Work, WorkIdentifier, WorkIdentifiers } from "../types";
import { connectionsOf, ResearchError, searchWorks } from "./service";

import { RESEARCH_QUERY_RESOURCE_TYPE } from "../types";

export { RESEARCH_QUERY_RESOURCE_TYPE };
const SEEN_CAP = 2_000;
const LATEST_CAP = 30;

export interface FollowWorkLite {
  key: string;
  title: string;
  year: number | null;
  venue: string | null;
  authors: string;
  identifiers: WorkIdentifiers;
  landingUrl: string | null;
}

export interface FollowDto {
  contentId: string;
  kind: "search" | "citations";
  scopeId: string | null;
  text: string | null;
  newCount: number;
  latest: FollowWorkLite[];
  lastCheckedAt: string | null;
}

interface FollowQuery {
  scopeId?: string;
  text?: string;
  identifiers?: WorkIdentifier[];
  latest?: FollowWorkLite[];
}

function lite(work: Work): FollowWorkLite {
  const names = work.authors.map((author) => author.name);
  return {
    key: work.key,
    title: work.title,
    year: work.year,
    venue: work.venue,
    authors: names.length > 3 ? `${names.slice(0, 3).join(", ")} et al.` : names.join(", "),
    identifiers: work.identifiers,
    landingUrl: work.landingUrl,
  };
}

type FollowRow = NonNullable<Awaited<ReturnType<typeof prisma.researchFollow.findFirst>>>;

function toDto(row: FollowRow): FollowDto {
  const query = (row.query ?? {}) as FollowQuery;
  return {
    contentId: row.contentId,
    kind: row.kind as FollowDto["kind"],
    scopeId: query.scopeId ?? null,
    text: query.text ?? null,
    newCount: row.newKeys.length,
    latest: query.latest ?? [],
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
  };
}

async function currentWorks(ownerId: string, kind: string, query: FollowQuery): Promise<Work[]> {
  if (kind === "search") {
    // Recent AND relevant: the sources' relevance ranking over the last two
    // years. (Sorting by date instead lets sources return weak matches.)
    const parsed = toResearchQuery(query.text ?? "");
    const recentFrom = new Date().getFullYear() - 1;
    const { works } = await searchWorks({ ownerId, scopeId: query.scopeId ?? "scholarly", query: { ...parsed, yearFrom: Math.max(parsed.yearFrom ?? 0, recentFrom) } });
    return works.slice(0, 60);
  }
  const page = await connectionsOf(ownerId, query.identifiers ?? [], "citedBy");
  return page.works;
}

export async function followSearch(input: { ownerId: string; scopeId: string; text: string; parentId?: string | null }): Promise<FollowDto> {
  const text = input.text.replace(/\s+/g, " ").trim();
  const scope = researchScope(input.scopeId);
  if (!text) throw new ResearchError("Search for something first");
  if (!scope || scope.status !== "available" || scope.local) throw new ResearchError("That scope can't be followed");
  const parentId = await resolveFolderTarget(input.ownerId, input.parentId ?? null);
  const title = `Following: ${text}`.slice(0, 255);
  const url = `https://openalex.org/works?search=${encodeURIComponent(text)}`;
  const node = await prisma.contentNode.create({
    data: {
      ownerId: input.ownerId,
      title,
      slug: await generateUniqueSlug(title, input.ownerId),
      contentType: "external",
      parentId,
      displayOrder: 0,
      externalPayload: {
        create: {
          url,
          normalizedUrl: url,
          canonicalUrl: url,
          subtype: "website",
          description: `New results for “${text}” in ${scope.label}.`,
          resourceType: RESEARCH_QUERY_RESOURCE_TYPE,
          sourceDomain: "openalex.org",
          sourceHostname: "openalex.org",
          preview: {},
        },
      },
    },
    select: { id: true },
  });
  await placeExistingRow({ ownerId: input.ownerId, rowId: node.id, parentId, placement: "top" });
  const works = await currentWorks(input.ownerId, "search", { scopeId: scope.id, text }).catch(() => [] as Work[]);
  const row = await prisma.researchFollow.create({
    data: {
      ownerId: input.ownerId,
      contentId: node.id,
      kind: "search",
      query: { scopeId: scope.id, text, latest: [] } as unknown as Prisma.InputJsonValue,
      seenKeys: works.map((work) => work.key),
      newKeys: [],
      lastCheckedAt: new Date(),
    },
  });
  return toDto(row);
}

export async function followCitations(ownerId: string, contentId: string): Promise<FollowDto> {
  const meta = await prisma.workMeta.findFirst({ where: { contentId, ownerId, content: { deletedAt: null } }, select: { identifiers: true } });
  if (!meta) throw new ResearchError("Only saved papers can be followed", 404);
  const identifiers = Object.entries((meta.identifiers ?? {}) as WorkIdentifiers).flatMap(([scheme, values]) =>
    scheme === "url" || scheme === "zotero" ? [] : (values ?? []).map((value) => ({ scheme, value }))
  );
  const existing = await prisma.researchFollow.findFirst({ where: { contentId, ownerId } });
  if (existing) return toDto(existing);
  const works = await currentWorks(ownerId, "citations", { identifiers }).catch(() => [] as Work[]);
  const row = await prisma.researchFollow.create({
    data: {
      ownerId,
      contentId,
      kind: "citations",
      query: { identifiers, latest: [] } as unknown as Prisma.InputJsonValue,
      seenKeys: works.map((work) => work.key),
      newKeys: [],
      lastCheckedAt: new Date(),
    },
  });
  return toDto(row);
}

export async function getFollow(ownerId: string, contentId: string): Promise<FollowDto | null> {
  const row = await prisma.researchFollow.findFirst({ where: { contentId, ownerId } });
  return row ? toDto(row) : null;
}

/** Look again: anything not seen before is new (kept until marked seen). */
export async function checkFollow(ownerId: string, contentId: string): Promise<FollowDto> {
  const row = await prisma.researchFollow.findFirst({ where: { contentId, ownerId } });
  if (!row) throw new ResearchError("Not followed", 404);
  const query = (row.query ?? {}) as FollowQuery;
  const works = await currentWorks(ownerId, row.kind, query);
  const seen = new Set(row.seenKeys);
  const already = new Set(row.newKeys);
  // Federated results shift a little between calls (a source rate-limited
  // once, answering the next time), so an old paper can surface unseen. New
  // means unseen AND recent (this year or last) — or undated.
  const recentFrom = new Date().getFullYear() - 1;
  const fresh = works.filter((work) => !seen.has(work.key) && !already.has(work.key) && (work.year === null || work.year >= recentFrom));
  // Older unseen results join the seen set quietly, so they never count later.
  const quietlySeen = works.filter((work) => !seen.has(work.key) && !fresh.includes(work)).map((work) => work.key);
  const latest = [...fresh.map(lite), ...(query.latest ?? [])].slice(0, LATEST_CAP);
  const updated = await prisma.researchFollow.update({
    where: { id: row.id },
    data: {
      seenKeys: [...row.seenKeys, ...quietlySeen].slice(-SEEN_CAP),
      newKeys: [...row.newKeys, ...fresh.map((work) => work.key)].slice(-LATEST_CAP * 2),
      query: { ...query, latest } as unknown as Prisma.InputJsonValue,
      lastCheckedAt: new Date(),
    },
  });
  return toDto(updated);
}

export async function markFollowSeen(ownerId: string, contentId: string): Promise<FollowDto> {
  const row = await prisma.researchFollow.findFirst({ where: { contentId, ownerId } });
  if (!row) throw new ResearchError("Not followed", 404);
  const query = (row.query ?? {}) as FollowQuery;
  const updated = await prisma.researchFollow.update({
    where: { id: row.id },
    data: {
      seenKeys: [...new Set([...row.seenKeys, ...row.newKeys])].slice(-SEEN_CAP),
      newKeys: [],
      query: { ...query, latest: [] } as unknown as Prisma.InputJsonValue,
    },
  });
  return toDto(updated);
}

export async function unfollow(ownerId: string, contentId: string): Promise<void> {
  await prisma.researchFollow.deleteMany({ where: { contentId, ownerId } });
}

/** The daily backstop: follows not checked for ~a day, oldest first, a few per run. */
export async function checkDueFollows(limit = 25): Promise<{ checked: number; withNew: number; failed: number }> {
  const due = await prisma.researchFollow.findMany({
    where: { OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(Date.now() - 20 * 3_600_000) } }], content: { deletedAt: null } },
    orderBy: { lastCheckedAt: "asc" },
    take: limit,
    select: { ownerId: true, contentId: true },
  });
  let withNew = 0;
  let failed = 0;
  for (const follow of due) {
    try {
      const result = await checkFollow(follow.ownerId, follow.contentId);
      if (result.newCount) withNew++;
    } catch {
      failed++;
    }
  }
  return { checked: due.length, withNew, failed };
}
