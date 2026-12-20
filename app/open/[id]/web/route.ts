/**
 * `/open/<uuid>/web`: the garden link that always means "in the browser"
 * (MCP-LINK-CHOICE). The launcher page tries the desktop app first; this one never
 * does, so an AI that is told the person wants the browser can hand over a link
 * that doesn't bounce through the app.
 *
 * A plain redirect, not a page: it reveals nothing (it never reads the database),
 * and the only place it can send anyone is `/content?content=<uuid>` on THIS site.
 * `/content` is protected, so a signed-out visitor goes through sign-in and lands
 * on the item (proxy.ts keeps the id across the hop). A non-UUID is a 404.
 */

import { notFound } from "next/navigation";
import { normalizeContentId, workspacePathFor } from "@/lib/domain/content/open-link";

export function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return params.then(({ id: raw }) => {
    const contentId = normalizeContentId(raw);
    if (!contentId) notFound();
    // A relative Location: it resolves against whatever host the client reached,
    // which a proxy-rewritten `req.url` would not.
    return new Response(null, {
      status: 307,
      headers: { Location: workspacePathFor(contentId), "Cache-Control": "no-store" },
    });
  });
}
