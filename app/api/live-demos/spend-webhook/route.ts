/**
 * POST /api/live-demos/spend-webhook — Vercel Spend Management's webhook
 * (LIVE-DEMOS-PLAN §14.6 layer 5). Signed with DEMO_SPEND_WEBHOOK_SECRET;
 * switches sandbox work off and stops running workspaces.
 */

import type { NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { handleSpendWebhook } from "@/extensions/live-demos/server/workspace-sweep";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: "/api/live-demos/spend-webhook" }, () => handleSpendWebhook(request));
}
