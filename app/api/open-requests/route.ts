/**
 * What an AI asked to show the user (MCP-APPS-PLAN §1.5). A garden page that is
 * open and in use asks here; the answer is whatever is waiting for the signed-in
 * account, handed over once, plus how soon to ask again.
 *
 * Asking also stamps "a garden window is alive", which is how `garden_open`
 * knows a request has somewhere to land. Redis only: nothing here reads the
 * database beyond the session the page already has (cached), so a page that
 * checks often does not keep the database awake.
 *
 * POST, not GET: asking takes the requests out of the inbox, and an
 * image-tag GET from another site must not be able to do that.
 */

import { NextRequest, NextResponse } from "next/server";
import { withRouteTrace, logger } from "@/lib/core/logger";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { claimOpens, isAiActive, stampWindowAlive } from "@/lib/domain/mcp/open-inbox";
import { pollDelayMs } from "@/lib/domain/mcp/open-inbox-pure";

const ROUTE_PATH = "/api/open-requests";

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      if (request.headers.get("sec-fetch-site") === "cross-site") return fail(403, "FORBIDDEN", "Ask from your garden.");
      const session = await getCurrentSession();
      if (!session) return fail(401, "UNAUTHORIZED", "Sign in to your garden.");

      const userId = session.user.id;
      await stampWindowAlive(userId);
      const [requests, active] = await Promise.all([claimOpens(userId), isAiActive(userId)]);
      return NextResponse.json({
        success: true,
        data: {
          requests: requests.map((r) => ({ contentId: r.contentId, title: r.title, client: r.client, mode: r.mode })),
          nextPollMs: pollDelayMs(active),
        },
      });
    } catch (error) {
      logger.error({ layer: "auth", event: "open_requests:caught", summary: "checking for open requests failed", error });
      return fail(500, "INTERNAL_ERROR", "Couldn't check for open requests.");
    }
  });
}
