/**
 * GET|POST /api/cron/demo-workspaces — every 10 minutes (vercel.json).
 *
 * Pauses idle (5 min) or long-running (2 h) cloud workspaces, all of them when
 * the sandbox wall is reached or the switch is off, and deletes the sandboxes
 * of deleted demos (LIVE-DEMOS-PLAN §14.6 layer 4). GET because Vercel crons
 * send GET — a POST-only cron never runs. Protected by the shared CRON_SECRET.
 * Also sends the daily digest of automatic dependency decisions (§16.4); it
 * runs at most once a day however often the sweep does.
 */

import { NextRequest, NextResponse } from "next/server";
import { runCronJob } from "@/lib/infrastructure/email";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { sweepWorkspaces } from "@/extensions/live-demos/server/workspace-sweep";
import { sendAutoAcceptDigest } from "@/extensions/live-demos/server/deps";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest) {
  return withRouteTrace(req, { route: "/api/cron/demo-workspaces" }, async () => {
    if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
      logger.warn({ layer: "route", event: "cron_demo_workspaces:rejected", summary: "missing or invalid cron secret", attrs: { reason: "unauthorized" } });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return runCronJob("demo-workspaces", async () => {
      const data = await sweepWorkspaces();
      await sendAutoAcceptDigest();
      return NextResponse.json({ success: true, data });
    });
  });
}

export const GET = handle;
export const POST = handle;
