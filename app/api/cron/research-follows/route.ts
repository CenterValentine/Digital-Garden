/**
 * GET|POST /api/cron/research-follows — daily Vercel Cron backstop for
 * followed searches and citations (lib/domain/research/server/follows.ts).
 * Follows are also checked whenever opened; this catches the rest.
 * Protected by CRON_SECRET (Vercel sends it as a Bearer token).
 */

import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { checkDueFollows } from "@/lib/domain/research/server/follows";

export const maxDuration = 300;

async function handle(req: NextRequest) {
  return withRouteTrace(req, { route: "/api/cron/research-follows" }, async () => {
    if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
      logger.warn({ layer: "external", event: "cron_research_follows:rejected", summary: "missing or invalid cron secret" });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const result = await checkDueFollows(25);
    logger.info({ layer: "external", event: "cron_research_follows:done", summary: `checked ${result.checked} follows`, attrs: result });
    return NextResponse.json({ success: true, data: result });
  });
}

export const GET = handle;
export const POST = handle;
