/**
 * GET /api/publishing/site-map: every site the user owns, with its sections and
 * articles at their public addresses. Backs the Publishing panel.
 */

import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { withSpan } from "@/lib/core/logger/span";
import { loadSiteAddresses } from "@/lib/domain/tenancy/publish-destination";
import type { SiteMapSection, SiteMapSite } from "@/extensions/publishing/lib/site-map";

export async function GET(req: NextRequest) {
  return withRouteTrace(req, { route: "/api/publishing/site-map" }, async () => {
    const session = await requireAuth();
    const owned = { tenant: { ownerId: session.user.id } };

    return withSpan(
      { layer: "content", name: "publishing:site_map" },
      { summary: "publishing site map" },
      async (span) => {
        const [tenants, paths, items, addresses] = await Promise.all([
          prisma.tenant.findMany({
            where: { ownerId: session.user.id },
            select: {
              id: true,
              displayName: true,
              hosts: { select: { host: true, verifiedAt: true } },
            },
            orderBy: { createdAt: "asc" },
          }),
          prisma.publicPath.findMany({
            where: owned,
            select: { id: true, parentId: true, tenantId: true, title: true, slug: true, description: true },
            orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }],
          }),
          prisma.publicItem.findMany({
            where: { ...owned, deletedAt: null },
            select: {
              id: true,
              contentNodeId: true,
              pathId: true,
              tenantId: true,
              slug: true,
              publicTitle: true,
              state: true,
              contentNode: { select: { title: true } },
            },
            orderBy: [{ lastPublishedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
          }),
          loadSiteAddresses(session.user.id, req.headers.get("host")),
        ]);

        const sections = new Map<string, SiteMapSection>(
          paths.map((p) => [
            p.id,
            {
              id: p.id,
              parentId: p.parentId,
              title: p.title,
              slug: p.slug,
              description: p.description,
              publicUrl: addresses.section(p.id),
              sections: [],
              articles: [],
            },
          ]),
        );
        for (const item of items) {
          sections.get(item.pathId)?.articles.push({
            id: item.id,
            contentNodeId: item.contentNodeId,
            title: item.publicTitle ?? item.contentNode.title,
            slug: item.slug,
            state: item.state,
            publicUrl: addresses.item(item),
          });
        }

        const roots = new Map<string, SiteMapSection[]>(tenants.map((t) => [t.id, []]));
        for (const p of paths) {
          const siblings =
            (p.parentId && sections.get(p.parentId)?.sections) || (p.tenantId && roots.get(p.tenantId));
          if (siblings) siblings.push(sections.get(p.id)!);
        }

        const sites: SiteMapSite[] = tenants.map((t) => {
          const publicUrl = addresses.site(t.id);
          return {
            id: t.id,
            name: t.displayName,
            publicUrl,
            connected: t.hosts.some((h) => h.verifiedAt && publicUrl === `https://${h.host}`),
            pendingHosts: t.hosts.filter((h) => !h.verifiedAt).map((h) => h.host),
            sections: roots.get(t.id)!,
          };
        });

        span.attr("site_count", sites.length).attr("article_count", items.length);
        return NextResponse.json({ sites });
      },
    );
  });
}
