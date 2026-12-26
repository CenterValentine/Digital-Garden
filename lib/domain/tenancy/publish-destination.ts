/**
 * The destination of a published item is its section, and a section belongs to
 * exactly one site. Public pages look up section AND item by the same site, so
 * a mismatched pair is live nowhere: these helpers derive the site from the
 * section and refuse a pair that disagrees.
 */
import { prisma } from "@/lib/database/client";
import { TenantAuthError } from "./api";
import { sectionPath, siteOrigin } from "./site-address";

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
