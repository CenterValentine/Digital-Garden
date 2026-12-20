/**
 * sitemap.xml: every published page of the site this host serves
 * (MCP-APPS-PLAN §8). 404 on a host that serves no published site.
 */
import { buildSitemapXml } from "@/lib/domain/publishing/agent-readable";
import { listPublishedPages, requestOrigin, siteForRequest } from "@/lib/domain/publishing/site-agent-data";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const site = await siteForRequest();
  if (!site) return new Response("Not found", { status: 404 });
  const [origin, pages] = await Promise.all([requestOrigin(), listPublishedPages(site)]);
  return new Response(buildSitemapXml({ origin, pages }), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
