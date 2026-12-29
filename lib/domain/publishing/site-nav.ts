/**
 * How a visitor moves around a published site (PUBLISHED-THEMES-PLAN §3): where
 * home is, the links across the top, and the trail to the page they are on.
 * The links come from the site's sections, so they can't go stale.
 */
import { cache } from "react";
import { prisma } from "@/lib/database/client";
import type { SiteHome, SiteLook } from "@/lib/domain/platform/site-brand";
import { loadItemPath, loadSectionPath } from "@/lib/domain/tenancy/publish-destination";

export interface SiteLink {
  label: string;
  href: string;
}

export interface Crumb {
  label: string;
  /** Missing on the page the visitor is already on. */
  href?: string;
}

/** The site's front page, on its own address or under /u/<site>. */
const front = (basePath: string) => basePath || "/";

/** Where "home" goes. Anything that no longer exists falls back to the front page. */
export const resolveHomeHref = cache(async function resolveHomeHref(
  tenantId: string,
  kind: SiteHome["kind"],
  target: string,
  basePath: string,
): Promise<string> {
  if (kind === "url") return /^https?:\/\//i.test(target) ? target : front(basePath);
  if (kind === "section" && target) {
    const section = await prisma.publicPath.findFirst({ where: { id: target, tenantId }, select: { id: true } });
    const path = section ? await loadSectionPath(section.id) : null;
    return path ? `${basePath}${path}` : front(basePath);
  }
  if (kind === "item" && target) {
    const item = await prisma.publicItem.findFirst({
      where: { id: target, tenantId, state: "published", deletedAt: null },
      select: { slug: true, pathId: true },
    });
    const path = item ? await loadItemPath(item) : null;
    return path ? `${basePath}${path}` : front(basePath);
  }
  return front(basePath);
});

export function homeHref(tenantId: string, look: SiteLook | undefined, basePath: string): Promise<string> {
  const home = look?.home;
  return resolveHomeHref(tenantId, home?.kind ?? "front", (home?.kind === "url" ? home.url : home?.id) ?? "", basePath);
}

/** The top-level sections, in the order the owner keeps them. */
export async function loadSiteLinks(tenantId: string, basePath: string): Promise<SiteLink[]> {
  const sections = await prisma.publicPath.findMany({
    where: { tenantId, parentId: null },
    select: { slug: true, title: true },
    orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
  });
  return sections.map((section) => ({ label: section.title, href: `${basePath}/${section.slug}` }));
}

/**
 * Home, then every section from the top down to `sectionId`. Whatever the
 * visitor is on is passed as `current` and is never a link.
 */
export async function loadCrumbs({
  tenantId,
  look,
  sectionId,
  basePath,
  current,
  at,
}: {
  tenantId: string;
  look: SiteLook | undefined;
  sectionId: string | null;
  basePath: string;
  current?: string;
  /** This page's address. On the home page itself there is no trail to show. */
  at?: string;
}): Promise<Crumb[]> {
  const sections = await prisma.publicPath.findMany({
    where: { tenantId },
    select: { id: true, slug: true, title: true, parentId: true },
  });
  const byId = new Map(sections.map((section) => [section.id, section]));

  const chain: (typeof sections)[number][] = [];
  const seen = new Set<string>();
  for (let next = sectionId; next && !seen.has(next); next = byId.get(next)?.parentId ?? null) {
    seen.add(next);
    const section = byId.get(next);
    if (!section) break;
    chain.unshift(section);
  }

  let path = basePath;
  const trail: Crumb[] = chain.map((section) => {
    path += `/${section.slug}`;
    return { label: section.title, href: path };
  });

  const home = await homeHref(tenantId, look, basePath);
  if (at === home) return [];
  // Home may be one of these sections; don't list it twice.
  const rest = trail.filter((crumb) => crumb.href !== home);
  return [{ label: "Home", href: home }, ...rest, ...(current ? [{ label: current }] : [])];
}
