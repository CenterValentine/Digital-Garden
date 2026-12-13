/**
 * robots.txt: the owner's crawler signals for the site this host serves
 * (MCP-APPS-PLAN §8, D21), or the app's own rules on the platform host.
 * Host-dependent, so never prerendered; cached at the edge for an hour.
 */
import { buildPlatformRobotsTxt, buildRobotsTxt } from "@/lib/domain/publishing/agent-readable";
import { readSiteSignals, requestOrigin, siteForRequest } from "@/lib/domain/publishing/site-agent-data";

export const dynamic = "force-dynamic";

const HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

export async function GET(): Promise<Response> {
  const site = await siteForRequest();
  if (!site) return new Response(buildPlatformRobotsTxt(), { headers: HEADERS });
  const [origin, signals] = await Promise.all([requestOrigin(), readSiteSignals(site)]);
  return new Response(buildRobotsTxt({ origin, signals }), { headers: HEADERS });
}
