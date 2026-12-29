/**
 * The destination of a published item is its section, and a section belongs to
 * exactly one site. Public pages look up section AND item by the same site, so
 * a mismatched pair is live nowhere: these helpers derive the site from the
 * section and refuse a pair that disagrees.
 */
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { TenantAuthError } from "./api";
import { isValidSlug } from "@/extensions/publishing/lib/slug";
import { sectionPath, siteOrigin, type PathNode } from "./site-address";

/** How many missing sections one request may create on the way. */
const MAX_NEW_SECTIONS = 10;

/**
 * The site that owns `pathId`. Throws when the user doesn't own the section, or
 * when `expectedTenantId` names a different site.
 */
export async function resolveSectionTenantId(
  userId: string,
  pathId: string,
  expectedTenantId?: string | null,
): Promise<string> {
  const path = await prisma.publicPath.findFirst({
    where: { id: pathId, tenant: { ownerId: userId } },
    select: { tenantId: true },
  });
  if (!path?.tenantId) {
    throw new TenantAuthError("Section not found", 404, "path_not_found");
  }
  if (expectedTenantId && expectedTenantId !== path.tenantId) {
    throw new TenantAuthError(
      "That section belongs to a different site. Choose a section on the same site.",
      400,
      "path_tenant_mismatch",
    );
  }
  return path.tenantId;
}

export interface SiteAddresses {
  /** The site's address, "" when it is the origin the user is on. Null for an unknown site. */
  site(tenantId: string | null): string | null;
  /** The section's address, parents included. */
  section(pathId: string): string | null;
  /** The item's address, or null when its section is on another site: no URL reaches it. */
  item(item: { tenantId: string | null; pathId: string; slug: string }): string | null;
}

/** Public addresses for every site and section the user owns. */
export async function loadSiteAddresses(
  userId: string,
  requestHost: string | null,
): Promise<SiteAddresses> {
  const [tenants, paths] = await Promise.all([
    prisma.tenant.findMany({
      where: { ownerId: userId },
      select: {
        id: true,
        slug: true,
        hosts: {
          where: { verifiedAt: { not: null } },
          select: { host: true, isPrimary: true },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    prisma.publicPath.findMany({
      where: { tenant: { ownerId: userId } },
      select: { id: true, slug: true, parentId: true, tenantId: true },
    }),
  ]);

  const platformDomain = process.env.PLATFORM_DOMAIN?.trim().toLowerCase() || null;
  const multitenant = process.env.MULTITENANT_ENABLED === "true";
  const origins = new Map(
    tenants.map((t) => [
      t.id,
      siteOrigin({ slug: t.slug, hosts: t.hosts, requestHost, platformDomain, multitenant }),
    ]),
  );
  const pathsById = new Map(paths.map((p) => [p.id, p]));

  const site = (tenantId: string | null) => (tenantId ? (origins.get(tenantId) ?? null) : null);
  const section = (pathId: string) => {
    const origin = site(pathsById.get(pathId)?.tenantId ?? null);
    const path = sectionPath(pathId, pathsById);
    return origin === null || path === null ? null : `${origin}${path}`;
  };
  return {
    site,
    section,
    item: ({ tenantId, pathId, slug }) => {
      if (!tenantId || pathsById.get(pathId)?.tenantId !== tenantId) return null;
      const base = section(pathId);
      return base === null ? null : `${base}/${slug}`;
    },
  };
}

/** A section's path on its site, parents included. Null when it no longer exists. */
export async function loadSectionPath(pathId: string): Promise<string | null> {
  const chain = new Map<string, PathNode>();
  let current: string | null = pathId;
  while (current && !chain.has(current)) {
    const node: PathNode | null = await prisma.publicPath.findUnique({
      where: { id: current },
      select: { slug: true, parentId: true },
    });
    if (!node) return null;
    chain.set(current, node);
    current = node.parentId;
  }
  return sectionPath(pathId, chain);
}

/** Every section's path on one site, by id. For lists, where one lookup each would add up. */
export async function loadSectionPaths(tenantId: string): Promise<(pathId: string, slug: string) => string> {
  const paths = await prisma.publicPath.findMany({
    where: { tenantId },
    select: { id: true, slug: true, parentId: true },
  });
  const byId = new Map(paths.map((p) => [p.id, p]));
  return (pathId, slug) => sectionPath(pathId, byId) ?? `/${slug}`;
}

/** An item's path on its site ("/guides/field-guide/soil-basics"). */
export async function loadItemPath(item: { pathId: string; slug: string }): Promise<string | null> {
  const section = await loadSectionPath(item.pathId);
  return section === null ? null : `${section}/${item.slug}`;
}

const CHANGE_THE_END = "Change the end of the address.";

/**
 * Why an article can't use an address in a section, or null when it is free.
 * Deleted articles count: their rows keep the (section, slug) pair. So do the
 * sections inside this one: the article would hide that section's page.
 */
export async function addressConflict(
  pathId: string,
  slug: string,
  exceptItemId?: string,
): Promise<string | null> {
  const [holder, section] = await Promise.all([
    prisma.publicItem.findFirst({
      where: { pathId, slug, ...(exceptItemId && { id: { not: exceptItemId } }) },
      select: { deletedAt: true },
    }),
    prisma.publicPath.findFirst({ where: { parentId: pathId, slug }, select: { title: true } }),
  ]);
  if (section) return `The section "${section.title}" already uses that address. ${CHANGE_THE_END}`;
  if (!holder) return null;
  return holder.deletedAt
    ? `A deleted article still holds that address. ${CHANGE_THE_END}`
    : `Another article already uses that address. ${CHANGE_THE_END}`;
}

/**
 * Why a section can't use an address, or null when it is free. Only published
 * articles count here: a draft has no page to hide, and is checked against
 * sections when it publishes.
 */
export async function sectionAddressConflict(
  address: { tenantId: string; parentId: string | null; slug: string },
  exceptId?: string,
): Promise<string | null> {
  const { parentId, slug } = address;
  const [section, article] = await Promise.all([
    // The unique index treats null parents as distinct, so it can't catch two
    // top-level sections with one address.
    prisma.publicPath.findFirst({
      where: { ...address, ...(exceptId && { id: { not: exceptId } }) },
      select: { title: true },
    }),
    parentId
      ? prisma.publicItem.findFirst({
          where: { pathId: parentId, slug, state: "published", deletedAt: null },
          select: { publicTitle: true, contentNode: { select: { title: true } } },
        })
      : null,
  ]);
  if (section) return `The section "${section.title}" already uses that address.`;
  if (article) {
    return `The article "${article.publicTitle ?? article.contentNode.title}" already uses that address.`;
  }
  return null;
}

/** Whether `pathId` is `ancestorId` or somewhere inside it. */
export async function isInsideSection(pathId: string, ancestorId: string): Promise<boolean> {
  const seen = new Set<string>();
  let current: string | null = pathId;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    const node: { parentId: string | null } | null = await prisma.publicPath.findUnique({
      where: { id: current },
      select: { parentId: true },
    });
    current = node?.parentId ?? null;
  }
  return false;
}

export interface NewSection {
  slug: string;
  title: string;
}

/** The `within` field of a request: sections to create on the way, outermost first. Null if malformed. */
export function readNewSections(value: unknown): NewSection[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_NEW_SECTIONS) return null;
  const sections: NewSection[] = [];
  for (const entry of value as Partial<NewSection>[]) {
    if (typeof entry?.slug !== "string" || typeof entry.title !== "string") return null;
    const title = entry.title.trim();
    if (!isValidSlug(entry.slug) || !title || title.length > 255) return null;
    sections.push({ slug: entry.slug, title });
  }
  return sections;
}

/** Create sections one inside the other. Returns the innermost one's id and path. */
export async function createSectionsWithin(
  tx: Prisma.TransactionClient,
  input: {
    ownerId: string;
    tenantId: string;
    parentId: string | null;
    /** The parent's path on the site, "" at the top. */
    parentPath: string;
    sections: readonly NewSection[];
  },
): Promise<{ id: string | null; path: string }> {
  const { ownerId, tenantId } = input;
  let id = input.parentId;
  let path = input.parentPath;
  for (const { slug, title } of input.sections) {
    path = `${path}/${slug}`;
    await clearRedirectFrom(tx, tenantId, path);
    const created: { id: string } = await tx.publicPath.create({
      data: { ownerId, tenantId, parentId: id, slug, title },
      select: { id: true },
    });
    id = created.id;
  }
  return { id, path };
}

/**
 * Something now lives at `path`, so an old redirect from it must go: public
 * pages follow redirects before they look for content.
 */
export async function clearRedirectFrom(
  tx: Prisma.TransactionClient,
  tenantId: string,
  path: string,
): Promise<void> {
  await tx.publicPathRedirect.deleteMany({ where: { tenantId, fromPath: path } });
}

/**
 * Send an old address to what used to live there. A section's redirect also
 * covers everything under it (see resolveRedirect). False when another site
 * already redirects from the same path: `fromPath` is unique across sites.
 */
export async function leaveRedirect(
  tx: Prisma.TransactionClient,
  input: { ownerId: string; tenantId: string; from: string } & (
    | { itemId: string; pathId?: undefined }
    | { pathId: string; itemId?: undefined }
  ),
): Promise<boolean> {
  const { ownerId, tenantId, from, itemId, pathId } = input;
  const existing = await tx.publicPathRedirect.findUnique({
    where: { fromPath: from },
    select: { tenantId: true },
  });
  if (existing && existing.tenantId !== tenantId) return false;
  const target = {
    toPublicItemId: itemId ?? null,
    toPathId: pathId ?? null,
    isActive: true,
    expiresAt: null,
  };
  await tx.publicPathRedirect.upsert({
    where: { fromPath: from },
    create: { ownerId, tenantId, fromPath: from, ...target },
    update: target,
  });
  return true;
}

interface FoundSection {
  id: string;
  slug: string;
  parentId: string | null;
}

/**
 * Finds the section an address names today, or used to name. A former address
 * counts when it is this very address, or when it ended the same way inside
 * what is now the same parent. That keeps links working in whatever order a
 * section and its parents were renamed or moved.
 */
function formerSections(tenantId: string, active: Prisma.PublicPathRedirectWhereInput) {
  const memo = new Map<string, FoundSection | null>();
  const select = { id: true, slug: true, parentId: true } as const;

  return async function find(segments: readonly string[]): Promise<FoundSection | null> {
    const slug = segments[segments.length - 1];
    if (!slug) return null;
    const address = `/${segments.join("/")}`;
    const known = memo.get(address);
    if (known !== undefined) return known;
    memo.set(address, null); // Two former addresses can lead to each other.

    const top = segments.length === 1;
    const parent = top ? null : await find(segments.slice(0, -1));
    const parentId = parent?.id ?? null;
    let found: FoundSection | null = null;
    if (top || parent) {
      found = await prisma.publicPath.findFirst({ where: { tenantId, parentId, slug }, select });
    }
    if (!found) {
      const rows = await prisma.publicPathRedirect.findMany({
        where: { ...active, fromPath: { endsWith: `/${slug}` }, toPath: { tenantId } },
        select: { fromPath: true, toPath: { select } },
        orderBy: { updatedAt: "desc" },
        take: 50,
      });
      // Checked again here: "_" in an address is a wildcard to the query.
      const former = rows.filter((r) => r.toPath && r.fromPath.endsWith(`/${slug}`));
      found =
        former.find((r) => r.fromPath === address)?.toPath ??
        (top || parent ? former.find((r) => r.toPath?.parentId === parentId)?.toPath : null) ??
        null;
      if (!found && parent) {
        for (const row of former) {
          if ((await find(row.fromPath.split("/").slice(1, -1)))?.id !== parent.id) continue;
          found = row.toPath;
          break;
        }
      }
    }
    memo.set(address, found);
    return found;
  };
}

/**
 * Where an address with nothing at it leads now, or null. Call it only after
 * looking for content.
 *
 * An article's redirect is matched whole. Otherwise the longest part of the
 * address that names a section, now or formerly, is replaced by where that
 * section is today. So one row per rename or move keeps everything under it
 * reachable.
 */
export async function resolveRedirect(tenantId: string, segments: string[]): Promise<string | null> {
  const from = `/${segments.join("/")}`;
  const active = {
    tenantId,
    isActive: true,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  };

  const exact = await prisma.publicPathRedirect.findFirst({
    where: { ...active, fromPath: from },
    select: { toPublicItem: { select: { pathId: true, slug: true, state: true, deletedAt: true } } },
  });
  const moved = exact?.toPublicItem;
  if (moved) return moved.state === "published" && !moved.deletedAt ? loadItemPath(moved) : null;

  const find = formerSections(tenantId, active);
  let section: FoundSection | null = null;
  let depth = segments.length;
  while (depth > 0 && !(section = await find(segments.slice(0, depth)))) depth -= 1;
  if (!section) return null;
  const rest = segments.slice(depth);

  // An article that left this section, or changed its name, while the section
  // had another address.
  const last = rest[0];
  if (last && rest.length === 1) {
    const live = await prisma.publicItem.findFirst({
      where: { tenantId, pathId: section.id, slug: last, state: "published", deletedAt: null },
      select: { id: true },
    });
    const rows = live
      ? []
      : await prisma.publicPathRedirect.findMany({
          where: {
            ...active,
            fromPath: { endsWith: `/${last}` },
            toPublicItem: { tenantId, state: "published", deletedAt: null },
          },
          select: { fromPath: true, toPublicItem: { select: { pathId: true, slug: true } } },
          orderBy: { updatedAt: "desc" },
          take: 50,
        });
    for (const { fromPath, toPublicItem: item } of rows) {
      if (!item || !fromPath.endsWith(`/${last}`)) continue;
      const wasHere =
        item.pathId === section.id || (await find(fromPath.split("/").slice(1, -1)))?.id === section.id;
      if (wasHere) return loadItemPath(item);
    }
  }

  const today = await loadSectionPath(section.id);
  if (today === null) return null;
  const to = [today, ...rest].join("/");
  return to === from ? null : to;
}
