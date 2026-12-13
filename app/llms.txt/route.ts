/**
 * llms.txt: the site's pages, linked to their Markdown, for AI readers
 * (MCP-APPS-PLAN §8). 404 on a host that serves no published site.
 */
import { buildLlmsTxt } from "@/lib/domain/publishing/agent-readable";
import { listPublishedPages, requestOrigin, siteForRequest } from "@/lib/domain/publishing/site-agent-data";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const site = await siteForRequest();
  if (!site) return new Response("Not found", { status: 404 });
  const [origin, pages] = await Promise.all([requestOrigin(), listPublishedPages(site)]);
  return new Response(buildLlmsTxt({ origin, siteTitle: site.displayName, pages }), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
