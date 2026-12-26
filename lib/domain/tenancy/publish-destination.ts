/**
 * The destination of a published item is its section, and a section belongs to
 * exactly one site. Public pages look up section AND item by the same site, so
 * a mismatched pair is live nowhere: these helpers derive the site from the
 * section and refuse a pair that disagrees.
 */
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { TenantAuthError } from "./api";
import { sectionPath, siteOrigin, type PathNode } from "./site-address";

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

/** An item's path on its site ("/guides/field-guide/soil-basics"). */
export async function loadItemPath(item: { pathId: string; slug: string }): Promise<string | null> {
  const section = await loadSectionPath(item.pathId);
  return section === null ? null : `${section}/${item.slug}`;
}

/**
 * Why an address can't be used in a section, or null when it is free. Deleted
 * articles count: their rows keep the (section, slug) pair.
 */
export async function addressConflict(
  pathId: string,
  slug: string,
  exceptItemId?: string,
): Promise<string | null> {
  const holder = await prisma.publicItem.findFirst({
    where: { pathId, slug, ...(exceptItemId && { id: { not: exceptItemId } }) },
    select: { deletedAt: true },
  });
  if (!holder) return null;
  return holder.deletedAt
    ? "A deleted article still holds that address. Change the end of the address."
    : "Another article already uses that address. Change the end of the address.";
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

/**
 * Where an address with nothing at it leads now, or null. Call it only after
 * looking for content.
 *
 * An article's redirect is matched whole. Sections are matched level by level:
 * the one with that name today, else the one that used to have it under the
 * same parent. So one row per rename keeps everything under it reachable, in
 * whatever order a section and its parents were renamed. The result uses
 * today's names, so following it can't lead back.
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

  const today: string[] = [];
  let parentId: string | null = null;
  for (const slug of segments) {
    let section: { id: string; slug: string } | null = await prisma.publicPath.findFirst({
      where: { tenantId, parentId, slug },
      select: { id: true, slug: true },
    });
    if (!section) {
      const former: { fromPath: string; toPath: { id: string; slug: string } | null }[] =
        await prisma.publicPathRedirect.findMany({
          where: { ...active, fromPath: { endsWith: `/${slug}` }, toPath: { tenantId, parentId } },
          select: { fromPath: true, toPath: { select: { id: true, slug: true } } },
          orderBy: { updatedAt: "desc" },
        });
      // Checked again here: "_" in an address is a wildcard to the query.
      section = former.find((r) => r.fromPath.endsWith(`/${slug}`))?.toPath ?? null;
    }
    if (!section) break;
    today.push(section.slug);
    parentId = section.id;
  }

  // An article renamed while its section had another address.
  const last = segments[segments.length - 1];
  if (parentId && last && today.length === segments.length - 1) {
    const live = await prisma.publicItem.findFirst({
      where: { tenantId, pathId: parentId, slug: last, state: "published", deletedAt: null },
      select: { id: true },
    });
    const former = live
      ? []
      : await prisma.publicPathRedirect.findMany({
          where: {
            ...active,
            fromPath: { endsWith: `/${last}` },
            toPublicItem: { pathId: parentId, state: "published", deletedAt: null },
          },
          select: { fromPath: true, toPublicItem: { select: { slug: true } } },
          orderBy: { updatedAt: "desc" },
        });
    const item = former.find((r) => r.fromPath.endsWith(`/${last}`))?.toPublicItem;
    if (item) return `/${[...today, item.slug].join("/")}`;
  }

  const to = `/${[...today, ...segments.slice(today.length)].join("/")}`;
  return to === from ? null : to;
}

/** The section already at an address, or null when it is free. */
export async function sectionAt(
  address: { tenantId: string; parentId: string | null; slug: string },
  exceptId?: string,
): Promise<{ title: string } | null> {
  // The unique index treats null parents as distinct, so it can't catch two
  // top-level sections with one address.
  return prisma.publicPath.findFirst({
    where: { ...address, ...(exceptId && { id: { not: exceptId } }) },
    select: { title: true },
  });
}
