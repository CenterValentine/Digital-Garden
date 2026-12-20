/**
 * The Markdown alternate of a published page (MCP-APPS-PLAN §8):
 * `/<path>/<slug>.md` is rewritten here by next.config.ts. Serves only what a
 * visitor can already read: a PUBLISHED item of THIS host's site, its published
 * revision, through the shared reader-safe body (private content, comment
 * anchors and Note Window ids removed).
 */
import { resolvePublicItem } from "@/lib/domain/tenancy";
import { publishedMarkdown } from "@/lib/domain/publishing/agent-readable";
import { siteForRequest } from "@/lib/domain/publishing/site-agent-data";
import type { JSONContent } from "@tiptap/core";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await ctx.params;
  if (!path?.length) return notFound();
  const site = await siteForRequest();
  if (!site) return notFound();

  const slug = path[path.length - 1]!;
  const item = await resolvePublicItem(site.tenantId, path.slice(0, -1), slug);
  if (!item || item.state !== "published" || item.deletedAt) return notFound();

  const body = item.publishedRevision?.bodyJson as JSONContent | null | undefined;
  if (!body || !body.content?.length) return notFound();

  const markdown = publishedMarkdown({ title: item.publicTitle || item.slug, bodyJson: body });
  return new Response(markdown, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "public, s-maxage=300, stale-while-revalidate=3600",
      vary: "Accept",
    },
  });
}
