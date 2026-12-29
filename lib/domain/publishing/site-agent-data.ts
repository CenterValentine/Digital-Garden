import { loadSectionPaths } from "@/lib/domain/tenancy/publish-destination";
import "server-only";

/**
 * The server half of a site that AI can read (MCP-APPS-PLAN §8): which site a
 * request is for, what the owner asked of crawlers, and the pages that are
 * published. Routes call this and hand the rows to the pure builders in
 * agent-readable.ts.
 */
import { headers } from "next/headers";
import { prisma } from "@/lib/database/client";
import { getUserSettings } from "@/lib/features/settings/operations";
import { getCurrentTenant, normalizeHost, resolveTenantByHost } from "@/lib/domain/tenancy";
import type { ResolvedTenant } from "@/lib/domain/tenancy";
import {
  normalizeOverrides,
  normalizeSignals,
  type CrawlerSignals,
  type PathOverride,
  type PublishedPage,
} from "./agent-readable";

const MULTITENANT_ENABLED = process.env.MULTITENANT_ENABLED === "true";
const PLATFORM_DOMAIN = process.env.PLATFORM_DOMAIN?.trim().toLowerCase();

/**
 * The origin the visitor reached, so both of the owner's domains are right
 * (BOTH domains always work: never a configured host).
 */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  const forwarded = h.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwarded || (/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * The published site this request is for, or null when the host serves the app
 * itself (the platform domain) or is unknown. Mirrors proxy.ts: the platform
 * domain is never a tenant, and `/api/` paths get no injected tenant header, so
 * this resolves from the Host header directly.
 */
export async function siteForRequest(): Promise<ResolvedTenant | null> {
  const host = (await headers()).get("host");
  if (MULTITENANT_ENABLED) {
    if (PLATFORM_DOMAIN && normalizeHost(host) === PLATFORM_DOMAIN) return null;
    return resolveTenantByHost(host);
  }
  return (await getCurrentTenant())?.tenant ?? null;
}

/** What the owner asked of crawlers for this site: the site-wide signals and the per-path overrides. */
export async function readSiteAccess(site: ResolvedTenant): Promise<{ signals: CrawlerSignals; overrides: PathOverride[] }> {
  const settings = await getUserSettings(site.ownerId);
  const stored = settings.agentAccess?.sites?.[site.tenantId];
  return { signals: normalizeSignals(stored), overrides: normalizeOverrides(stored?.overrides) };
}

export async function readSiteSignals(site: ResolvedTenant): Promise<CrawlerSignals> {
  return (await readSiteAccess(site)).signals;
}

/** Published, not deleted: what a visitor can open right now. */
export async function listPublishedPages(site: ResolvedTenant): Promise<PublishedPage[]> {
  const sectionPathOf = await loadSectionPaths(site.tenantId);
  const items = await prisma.publicItem.findMany({
    where: { tenantId: site.tenantId, state: "published", deletedAt: null },
    select: {
      slug: true,
      pathId: true,
      publicTitle: true,
      lastPublishedAt: true,
      path: { select: { slug: true, title: true } },
      blogPostPayload: { select: { excerpt: true } },
    },
    orderBy: { lastPublishedAt: "desc" },
    take: 1000,
  });
  return items.map((item) => ({
    path: `${sectionPathOf(item.pathId, item.path.slug)}/${item.slug}`,
    title: item.publicTitle || item.slug,
    summary: item.blogPostPayload?.excerpt ?? null,
    section: item.path.title,
    updatedAt: item.lastPublishedAt,
  }));
}
