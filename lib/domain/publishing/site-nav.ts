/**
 * How a visitor moves around a published site (PUBLISHED-THEMES-PLAN §3): where
 * home is, the links across the top, and the trail to the page they are on.
 * The links come from the site's sections, so they can't go stale.
 */
import { cache } from "react";
import { prisma } from "@/lib/database/client";
import type { SiteHome, SiteLook } from "@/lib/domain/platform/site-brand";
import type { NavLinkSetting } from "./themes/contract";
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

/**
 * The links across the top. They start as the top-level sections; the owner can
 * reorder, hide or rename them, or add one to an article or another site. A new
 * section joins the end unless it was hidden.
 */
export async function loadSiteLinks(tenantId: string, basePath: string, chosen?: NavLinkSetting[]): Promise<SiteLink[]> {
  const sections = await prisma.publicPath.findMany({
    where: { tenantId, parentId: null },
    select: { id: true, slug: true, title: true },
    orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
  });
  const toLink = (section: (typeof sections)[number]) => ({ label: section.title, href: `${basePath}/${section.slug}` });
  if (!chosen?.length) return sections.map(toLink);

  const byId = new Map(sections.map((section) => [section.id, section]));
  const mentioned = new Set<string>();
  const links: SiteLink[] = [];
  for (const link of chosen) {
    if (link.kind === "url") {
      if (!link.hidden && /^https?:\/\//i.test(link.url ?? "")) {
        links.push({ label: link.label || new URL(link.url!).hostname, href: link.url! });
      }
      continue;
    }
    if (!link.id) continue;
    mentioned.add(link.id);
    if (link.hidden) continue;
    if (link.kind === "section") {
      const section = byId.get(link.id);
      // A section deeper in the site can be linked too.
      const path = section ? `/${section.slug}` : await loadSectionPath(link.id);
      const title =
        section?.title ??
        (await prisma.publicPath.findFirst({ where: { id: link.id, tenantId }, select: { title: true } }))?.title;
      if (path && title) links.push({ label: link.label || title, href: `${basePath}${path}` });
      continue;
    }
    const item = await prisma.publicItem.findFirst({
      where: { id: link.id, tenantId, state: "published", deletedAt: null },
      select: { slug: true, pathId: true, publicTitle: true },
    });
    const path = item ? await loadItemPath(item) : null;
    if (item && path) links.push({ label: link.label || item.publicTitle || item.slug, href: `${basePath}${path}` });
  }
  return [...links, ...sections.filter((section) => !mentioned.has(section.id)).map(toLink)];
}

/** The trail to whatever is at `path` (site-relative), for a band the author designed. */
export async function loadCrumbsForPath(
  tenantId: string,
  look: SiteLook | undefined,
  path: string,
  basePath: string,
): Promise<Crumb[]> {
  const slugs = path.split("/").filter(Boolean);
  if (slugs.length === 0) return [];
  let parentId: string | null = null;
  let current: string | undefined;
  for (let i = 0; i < slugs.length; i += 1) {
    const section: { id: string; title: string } | null = await prisma.publicPath.findFirst({
      where: { tenantId, parentId, slug: slugs[i] },
      select: { id: true, title: true },
    });
    if (section && i < slugs.length - 1) {
      parentId = section.id;
      continue;
    }
    if (section) current = section.title;
    else if (parentId) {
      const item: { publicTitle: string | null } | null = await prisma.publicItem.findFirst({
        where: { tenantId, pathId: parentId, slug: slugs[i], state: "published", deletedAt: null },
        select: { publicTitle: true },
      });
      current = item?.publicTitle ?? slugs[i];
    }
    break;
  }
  return loadCrumbs({ tenantId, look, sectionId: parentId, basePath, current, at: `${basePath}${path}` });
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
