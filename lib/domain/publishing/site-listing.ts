/**
 * What a published page lists: a section's sections, a page of articles, and
 * the article-per-ring data Growth Rings draws. Published articles only.
 */
import type { CSSProperties } from "react";
import { prisma } from "@/lib/database/client";
import { coverStyle } from "@/lib/domain/content/cover-image";
import { loadSectionPaths } from "@/lib/domain/tenancy/publish-destination";
import { MAX_RINGS } from "./themes/rings";

export const PAGE_SIZE = 10;

export interface ArticleRow {
  id: string;
  href: string;
  title: string;
  intro: string | null;
  date: Date | null;
  section: string;
  minutes: number | null;
  tags: string[];
  cover?: CSSProperties;
}

export interface SectionRow {
  id: string;
  href: string;
  title: string;
  about: string | null;
  /** Its own articles and those of every section inside it. */
  articles: number;
  sections: number;
}

export interface ArticlePage {
  rows: ArticleRow[];
  page: number;
  pages: number;
  total: number;
}

const PUBLISHED = { state: "published", deletedAt: null } as const;

/** Newest first, by when a visitor could first read it. */
const NEWEST = [{ firstPublishedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }] as const;

const ARTICLE_SELECT = {
  id: true,
  slug: true,
  pathId: true,
  publicTitle: true,
  publicTags: true,
  firstPublishedAt: true,
  path: { select: { slug: true, title: true } },
  publishedRevision: { select: { readingTimeMinutes: true } },
  blogPostPayload: { select: { excerpt: true, coverImageUrl: true, coverPosition: true } },
} as const;

async function toRows(
  tenantId: string,
  basePath: string,
  where: { pathId?: string; id?: { not: string } },
  window: { skip?: number; take: number },
): Promise<ArticleRow[]> {
  const [items, pathOf] = await Promise.all([
    prisma.publicItem.findMany({
      where: { tenantId, ...PUBLISHED, ...where },
      select: ARTICLE_SELECT,
      orderBy: [...NEWEST],
      ...window,
    }),
    loadSectionPaths(tenantId),
  ]);
  return items.map((item) => ({
    id: item.id,
    href: `${basePath}${pathOf(item.pathId, item.path.slug)}/${item.slug}`,
    title: item.publicTitle ?? item.slug,
    intro: item.blogPostPayload?.excerpt ?? null,
    date: item.firstPublishedAt,
    section: item.path.title,
    minutes: item.publishedRevision?.readingTimeMinutes ?? null,
    tags: item.publicTags,
    cover: coverStyle(item.blogPostPayload?.coverImageUrl, item.blogPostPayload?.coverPosition),
  }));
}

/** The requested page number from `?page=`; anything odd is the first. */
export function readPageNumber(value: string | string[] | undefined): number {
  const page = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(page) && page > 1 ? page : 1;
}

/**
 * One page of articles, newest first. `skipNewest` leaves out the one a
 * "Newest" part already shows.
 */
export async function loadArticlePage({
  tenantId,
  basePath,
  pathId,
  page = 1,
  skipNewest = false,
}: {
  tenantId: string;
  basePath: string;
  /** Only this section's own articles. */
  pathId?: string;
  page?: number;
  skipNewest?: boolean;
}): Promise<ArticlePage> {
  const where = pathId ? { pathId } : {};
  const skipped = skipNewest ? 1 : 0;
  const all = await prisma.publicItem.count({ where: { tenantId, ...PUBLISHED, ...where } });
  const total = Math.max(0, all - skipped);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Past the end shows the last page rather than an empty one.
  const shown = Math.min(page, pages);
  const rows = total
    ? await toRows(tenantId, basePath, where, { skip: skipped + (shown - 1) * PAGE_SIZE, take: PAGE_SIZE })
    : [];
  return { rows, page: shown, pages, total };
}

/** The newest few, for "Newest" and "More from this section". */
export function loadNewest(
  tenantId: string,
  basePath: string,
  { pathId, except, take = 1 }: { pathId?: string; except?: string; take?: number } = {},
): Promise<ArticleRow[]> {
  return toRows(tenantId, basePath, { ...(pathId && { pathId }), ...(except && { id: { not: except } }) }, { take });
}

/** The sections directly inside `parentId` (the top level when null). */
export async function loadSectionRows(tenantId: string, parentId: string | null, basePath: string): Promise<SectionRow[]> {
  const [paths, counts, pathOf] = await Promise.all([
    prisma.publicPath.findMany({
      where: { tenantId },
      select: { id: true, slug: true, title: true, description: true, parentId: true },
      orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
    }),
    prisma.publicItem.groupBy({ by: ["pathId"], where: { tenantId, ...PUBLISHED }, _count: { _all: true } }),
    loadSectionPaths(tenantId),
  ]);
  const own = new Map(counts.map((row) => [row.pathId, row._count._all]));
  const inside = new Map<string | null, typeof paths>();
  for (const path of paths) inside.set(path.parentId, [...(inside.get(path.parentId) ?? []), path]);
  const seen = new Set<string>();
  const total = (id: string): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    const sum = (own.get(id) ?? 0) + (inside.get(id) ?? []).reduce((n, child) => n + total(child.id), 0);
    seen.delete(id);
    return sum;
  };
  return (inside.get(parentId) ?? []).map((path) => ({
    id: path.id,
    href: `${basePath}${pathOf(path.id, path.slug)}`,
    title: path.title,
    about: path.description,
    articles: total(path.id),
    sections: inside.get(path.id)?.length ?? 0,
  }));
}

/** Oldest first, the order rings grow in. `since` and `total` count every article. */
export async function loadRingArticles(
  tenantId: string,
  basePath: string,
): Promise<{ rings: ArticleRow[]; total: number; since: Date | null }> {
  const [newest, all] = await Promise.all([
    toRows(tenantId, basePath, {}, { take: MAX_RINGS }),
    prisma.publicItem.aggregate({
      where: { tenantId, ...PUBLISHED },
      _count: { _all: true },
      _min: { firstPublishedAt: true },
    }),
  ]);
  return { rings: newest.reverse(), total: all._count._all, since: all._min.firstPublishedAt };
}
