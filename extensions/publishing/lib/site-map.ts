import type { PublishState } from "@/lib/database/generated/prisma";

/** What GET /api/publishing/site-map returns: everything public, by address. */
export interface SiteMapArticle {
  id: string;
  contentNodeId: string;
  title: string;
  slug: string;
  state: PublishState;
  /** Null when no address reaches it: its section is on another site. */
  publicUrl: string | null;
}

export interface SiteMapSection {
  id: string;
  parentId: string | null;
  title: string;
  slug: string;
  description: string | null;
  publicUrl: string | null;
  sections: SiteMapSection[];
  articles: SiteMapArticle[];
}

export interface SiteMapSite {
  id: string;
  name: string;
  /** "" when it is the origin you are on. */
  publicUrl: string | null;
  /** The site's address is a domain you connected, and it is verified. */
  connected: boolean;
  /** Domains added to the site that don't lead to it yet. */
  pendingHosts: string[];
  sections: SiteMapSection[];
}

export function findSection(
  sites: readonly SiteMapSite[],
  id: string | null,
): { site: SiteMapSite; section: SiteMapSection } | null {
  if (!id) return null;
  const search = (sections: SiteMapSection[]): SiteMapSection | null => {
    for (const section of sections) {
      const found = section.id === id ? section : search(section.sections);
      if (found) return found;
    }
    return null;
  };
  for (const site of sites) {
    const section = search(site.sections);
    if (section) return { site, section };
  }
  return null;
}

/** "4 live, 1 draft" for a section and the sections inside it, or "2 sections" while they hold nothing. */
export function summarize(section: SiteMapSection): string {
  const count = { live: 0, draft: 0, other: 0, unreachable: 0 };
  const add = (s: SiteMapSection) => {
    for (const a of s.articles) {
      if (a.publicUrl === null) count.unreachable += 1;
      else if (a.state === "published") count.live += 1;
      else if (a.state === "draft") count.draft += 1;
      else count.other += 1;
    }
    s.sections.forEach(add);
  };
  add(section);
  const parts = [
    count.live && `${count.live} live`,
    count.draft && `${count.draft} draft${count.draft === 1 ? "" : "s"}`,
    count.other && `${count.other} not live`,
    count.unreachable && `${count.unreachable} not reachable`,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  const inside = section.sections.length;
  return inside > 0 ? `${inside} section${inside === 1 ? "" : "s"}` : "Empty";
}
