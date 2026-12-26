/**
 * GET /api/publishing/items/[id]/reachable
 *
 * Opens a published item's address the way a visitor would, so "Live" is
 * something we saw. The server does it because the site is usually on another
 * origin, where the browser can't read the response.
 *
 * reachable: true  = the page opened
 *            false = the site answered, but not with this page
 *            null  = no answer (a new domain, DNS, a local hostname)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { logger, withRouteTrace } from "@/lib/core/logger";
import { loadSiteAddresses } from "@/lib/domain/tenancy/publish-destination";

const TIMEOUT_MS = 8000;

async function opens(url: URL): Promise<boolean | null> {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.body?.cancel();
    // An unknown page on a personal site redirects home with a 200.
    return res.ok && new URL(res.url).pathname === url.pathname;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteTrace(req, { route: "/api/publishing/items/[id]/reachable" }, async () => {
    const session = await requireAuth();
    const { id } = await params;
    const item = await prisma.publicItem.findFirst({
      where: { id, tenant: { ownerId: session.user.id }, deletedAt: null },
      select: { tenantId: true, pathId: true, slug: true },
    });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const addresses = await loadSiteAddresses(session.user.id, req.headers.get("host"));
    const address = addresses.item(item);
    const reachable = address === null ? false : await opens(new URL(address, req.nextUrl.origin));
    if (reachable !== true) {
      logger.warn({
        layer: "content",
        event: "publishing_item_reachable:not_confirmed",
        summary: "published item did not open at its address",
        attrs: { public_item_id: id, answered: reachable !== null },
      });
    }
    return NextResponse.json({ reachable });
  });
}
