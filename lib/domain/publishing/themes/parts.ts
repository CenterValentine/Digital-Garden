/**
 * The parts a published page is made of (PUBLISHED-THEMES-PLAN §2). The owner
 * turns them on and off and orders them, per kind of page. Pure: the settings
 * screen and the pages share it.
 */

export const PAGE_KINDS = ["front", "section", "article"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const PART_IDS = {
  front: ["hero", "newest", "sections", "recent"],
  section: ["head", "sections", "articles", "recent"],
  // An article's title and body always show, so only what follows is a part.
  article: ["recent"],
} as const satisfies Record<PageKind, readonly string[]>;

export type PartId<K extends PageKind = PageKind> = (typeof PART_IDS)[K][number];

export interface PartSetting {
  id: string;
  on: boolean;
}

export type SiteParts = Partial<Record<PageKind, PartSetting[]>>;

/** A directory always lists the sections inside it (it shows nothing when there are none). */
const LOCKED: Record<PageKind, readonly string[]> = { front: [], section: ["sections"], article: [] };
const OFF_AT_FIRST: Record<PageKind, readonly string[]> = { front: [], section: ["recent"], article: [] };

export const isLockedPart = (kind: PageKind, id: string) => LOCKED[kind].includes(id);

/** Every part of a page in the owner's order, unknown ones dropped, new ones at the end. */
export function arrangeParts<K extends PageKind>(kind: K, saved?: PartSetting[]): { id: PartId<K>; on: boolean }[] {
  const known = PART_IDS[kind] as readonly string[];
  const seen = new Set<string>();
  const chosen = (saved ?? []).filter((part) => {
    if (!known.includes(part.id) || seen.has(part.id)) return false;
    seen.add(part.id);
    return true;
  });
  const rest = known.filter((id) => !seen.has(id)).map((id) => ({ id, on: !OFF_AT_FIRST[kind].includes(id) }));
  return [...chosen, ...rest].map(({ id, on }) => ({ id: id as PartId<K>, on: isLockedPart(kind, id) || on }));
}

/** The parts to draw, in order. */
export function shownParts<K extends PageKind>(kind: K, saved?: PartSetting[]): PartId<K>[] {
  return arrangeParts(kind, saved)
    .filter((part) => part.on)
    .map((part) => part.id);
}

export const PART_LABELS: Record<PageKind, Record<string, string>> = {
  front: { hero: "Title and art", newest: "Newest article", sections: "Sections", recent: "Recent, with pages" },
  section: { head: "Title", sections: "Sections inside", articles: "Articles, with pages", recent: "Recent from anywhere" },
  article: { recent: "More from this section" },
};
