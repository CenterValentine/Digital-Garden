/**
 * GET|POST /api/cron/demo-sweep — daily (vercel.json), LIVE-DEMOS-PLAN §7.
 *
 * Hard-deletes demo assistant transcripts past their 30 days (they are a
 * prospect's chat, not the owner's content, so they skip the trash), prunes
 * log DemoEvents older than 90 days and lapsed draft tokens. GET because
 * Vercel crons send GET. Protected by the shared CRON_SECRET.
 */

import { NextRequest, NextResponse } from "next/server";
import { runCronJob } from "@/lib/infrastructure/email";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { sweepDemoData } from "@/extensions/live-demos/server/transcripts";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest) {
  return withRouteTrace(req, { route: "/api/cron/demo-sweep" }, async () => {
    if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
      logger.warn({ layer: "route", event: "cron_demo_sweep:rejected", summary: "missing or invalid cron secret", attrs: { reason: "unauthorized" } });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return runCronJob("demo-sweep", async () => NextResponse.json({ success: true, data: await sweepDemoData() }));
  });
}

export const GET = handle;
export const POST = handle;
