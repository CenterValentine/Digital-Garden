/**
 * Where something new or moving will live, and what is in the way. The one set
 * of rules behind the Location map, the path field and their messages, so they
 * can't disagree. Pure and client-safe; the server checks again when saving.
 * Gate: scripts/validate-publish-destination.ts.
 */
import type { SiteMapSection, SiteMapSite } from "./site-map";
import { isValidSlug, readSegments, tidyPath, titleFromSlug } from "./slug";

export interface Placement {
  siteId: string;
  /** The existing section it goes inside. Null at the top of the site. */
  parentId: string | null;
  /** Sections to create on the way, outermost first. */
  add: string[];
  /** Its own part of the address. Null while that follows its name. */
  end: string | null;
}

/** What is being placed. Articles must be in a section; a section can be at the top. */
export type PlacedKind = "article" | "section";

export interface PlacedThing {
  kind: PlacedKind;
  /** Its id when it already has an address, so it is never in its own way. */
  id?: string;
}

export interface Holder {
  kind: "section" | "article";
  title: string;
  section?: SiteMapSection;
}

export interface LocationPlan {
  /** The section it goes inside, when that exists already. */
  parent: SiteMapSection | null;
  /** Sections to create, outermost first. */
  add: string[];
  /** Its own part of the address, "" when there is none yet. */
  end: string;
  /** The whole path on the site. */
  path: string;
  /** Nothing is missing and nothing is in the way. */
  ok: boolean;
  error: string | null;
  /** The next free name for the part that is taken. */
  free: string | null;
  /** An existing section to use in place of the first one in `add`. */
  similar: SiteMapSection | null;
}

/** The sections directly inside a section, or at the top of the site. */
function childrenOf(site: SiteMapSite, parentId: string | null): SiteMapSection[] {
  return parentId === null ? site.sections : (sectionChain(site, parentId).at(-1)?.sections ?? []);
}

/** A section and the ones it is inside, outermost first. Empty when it isn't on the site. */
export function sectionChain(site: SiteMapSite, id: string | null): SiteMapSection[] {
  if (id === null) return [];
  const search = (sections: SiteMapSection[]): SiteMapSection[] => {
    for (const section of sections) {
      if (section.id === id) return [section];
      const rest = search(section.sections);
      if (rest.length > 0) return [section, ...rest];
    }
    return [];
  };
  return search(site.sections);
}

/** Follows a path through the sections that exist, as far as they go. */
export function walkSections(
  site: SiteMapSite,
  segments: readonly string[],
  skipId?: string,
): { parentId: string | null; rest: string[] } {
  let sections = site.sections;
  let parentId: string | null = null;
  let depth = 0;
  for (const segment of segments) {
    const next = sections.find((s) => s.slug === segment && s.id !== skipId);
    if (!next) break;
    parentId = next.id;
    sections = next.sections;
    depth += 1;
  }
  return { parentId, rest: segments.slice(depth) };
}

/**
 * Turns what was typed into a placement. A path that exists means "inside it".
 * Parts that don't exist yet become new sections.
 */
export function readTypedPath(site: SiteMapSite, typed: string, thing: PlacedThing): Placement {
  const path = tidyPath(typed);
  const skipId = thing.kind === "section" ? thing.id : undefined;
  const { parentId, rest } = walkSections(site, readSegments(path), skipId);
  // An article has to be in a section, so a lone new part names the section.
  const allSections =
    thing.kind === "article" && (path.endsWith("/") || (parentId === null && rest.length === 1));
  return {
    siteId: site.id,
    parentId,
    add: allSections ? rest : rest.slice(0, -1),
    end: allSections ? null : (rest.at(-1) ?? null),
  };
}

/** The site a pasted link belongs to, when it is one of these. */
export function siteForLink(sites: readonly SiteMapSite[], typed: string): SiteMapSite | null {
  const link = typed.trim().toLowerCase().replace(/^https?:\/\//, "");
  const matches = (site: SiteMapSite) => {
    const home = site.publicUrl?.replace(/^https?:\/\//, "").replace(/\/$/, "");
    return Boolean(home) && (link === home || link.startsWith(`${home}/`));
  };
  return sites.find(matches) ?? null;
}

/**
 * What already has an address. Sections always hold theirs. Articles hold it
 * against a section once they are live, and against another article even as a
 * draft, because the database keeps one article per address.
 */
export function addressHolder(
  site: SiteMapSite,
  parentId: string | null,
  slug: string,
  thing: PlacedThing,
): Holder | null {
  const section = childrenOf(site, parentId).find(
    (s) => s.slug === slug && !(thing.kind === "section" && s.id === thing.id),
  );
  if (section) return { kind: "section", title: section.title, section };
  const article = sectionChain(site, parentId)
    .at(-1)
    ?.articles.find(
      (a) =>
        a.slug === slug &&
        (thing.kind === "article" ? a.id !== thing.id : a.state === "published"),
    );
  return article ? { kind: "article", title: article.title } : null;
}

/** How many single-letter changes turn one word into another. */
export function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const swap = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, swap);
    }
    previous = row;
  }
  return previous[b.length];
}

const looksLike = (a: string, b: string) =>
  editDistance(a, b) <= (Math.min(a.length, b.length) > 4 ? 2 : 1);

/** Works out the address for a placement, and whatever stands in the way. */
export function planLocation(
  site: SiteMapSite,
  placement: Placement,
  thing: PlacedThing,
  /** The address part its name gives, used while `placement.end` is null. */
  nameSlug: string,
): LocationPlan {
  const chain = sectionChain(site, placement.parentId);
  const parent = chain.at(-1) ?? null;
  const parentId = parent?.id ?? null;
  const { add } = placement;
  const end = placement.end ?? nameSlug;
  const path = `/${[...chain.map((s) => s.slug), ...add, end].join("/")}`;
  const plan: LocationPlan = {
    parent, add, end, path, ok: false, error: null, free: null, similar: null,
  };

  const bad = [...add, end].find((slug) => slug !== "" && !isValidSlug(slug));
  if (bad) return { ...plan, error: `“/${bad}” is too long. Use up to 120 characters.` };

  // Only the first new part can meet something: the rest go inside it.
  const first: PlacedThing = add.length > 0 ? { kind: "section" } : thing;
  const slug = add[0] ?? end;
  const holder = slug ? addressHolder(site, parentId, slug, first) : null;
  if (holder?.section && thing.kind === "section" && holder.section.id === thing.id) {
    return { ...plan, error: "A section can't go inside itself." };
  }
  // An article with no section has no address to compare yet.
  const homeless = thing.kind === "article" && !parent && add.length === 0;
  if (holder && !homeless) {
    let n = 2;
    while (addressHolder(site, parentId, `${slug}-${n}`, first)) n += 1;
    const what = holder.kind === "article" ? "The article " : "";
    return {
      ...plan,
      error: `${what}“${holder.title}” is already here. Two things can't share an address.`,
      free: `${slug}-${n}`,
      similar: (add.length > 0 && holder.section) || null,
    };
  }

  const similar =
    add.length > 0
      ? childrenOf(site, parentId).find((s) => s.id !== thing.id && looksLike(s.slug, add[0]))
      : undefined;
  return { ...plan, ok: Boolean(end) && !homeless, similar: similar ?? null };
}

/** The same placement with the part that is taken swapped for a free name. */
export function withFreeName(placement: Placement, free: string): Placement {
  return placement.add.length > 0
    ? { ...placement, add: [free, ...placement.add.slice(1)] }
    : { ...placement, end: free };
}

/** Names for the sections in `add`. The last can be named by the user. */
export function newSectionTitles(add: readonly string[], lastTitle?: string): string[] {
  return add.map((slug, i) => (i === add.length - 1 && lastTitle?.trim()) || titleFromSlug(slug));
}

export interface ParentRename {
  section: SiteMapSection;
  slug: string;
  /** Live articles whose address changes with it. */
  articles: number;
}

/**
 * Editing one middle part of a section's path most likely means "rename the
 * section that part belongs to", so offer that. Only when a single part
 * changed, and the end is the same or nearly.
 */
export function parentRename(
  site: SiteMapSite,
  sectionId: string,
  segments: readonly string[],
): ParentRename | null {
  const chain = sectionChain(site, sectionId);
  if (chain.length < 2 || chain.length !== segments.length) return null;
  const last = chain.length - 1;
  const changed = chain.slice(0, last).flatMap((s, i) => (s.slug === segments[i] ? [] : [i]));
  if (changed.length !== 1 || !looksLike(chain[last].slug, segments[last])) return null;
  const [at] = changed;
  const section = chain[at];
  const slug = segments[at];
  const taken = addressHolder(site, chain[at - 1]?.id ?? null, slug, { kind: "section", id: section.id });
  if (taken || !isValidSlug(slug)) return null;
  return { section, slug, articles: countLive(section) };
}

/** Live articles in a section and the ones inside it. */
export function countLive(section: SiteMapSection): number {
  return section.sections.reduce(
    (total, inner) => total + countLive(inner),
    section.articles.filter((a) => a.state === "published").length,
  );
}
