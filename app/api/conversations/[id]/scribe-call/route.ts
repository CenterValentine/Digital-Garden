/**
 * The card for one Scribe call that is waiting on the person: the server's own
 * description of what will run, and the id to decide on. Read-only. Deciding
 * is a POST to /api/approvals/[id], and nothing else decides.
 */

import { NextRequest, NextResponse } from "next/server";
import { withRouteTrace, logger } from "@/lib/core/logger";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { isUuid } from "@/lib/domain/content/uuid";
import { ownsScribeSession, readScribeCallCard } from "@/lib/domain/ai/scribe/approval-store";

const ROUTE_PATH = "/api/conversations/[id]/scribe-call";

type Params = Promise<{ id: string }>;

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function GET(request: NextRequest, { params }: { params: Params }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await getCurrentSession();
      if (!session) return fail(401, "UNAUTHORIZED", "Sign in to your garden.");

      const { id } = await params;
      const toolCallId = request.nextUrl.searchParams.get("toolCallId") ?? "";
      // One answer for "not yours", "not there" and "lapsed".
      const gone = () => fail(404, "NOT_FOUND", "This request can no longer be approved.");
      if (!isUuid(id) || !toolCallId || toolCallId.length > 200) return gone();
      if (!(await ownsScribeSession(session.user.id, id))) return gone();

      const card = await readScribeCallCard(session.user.id, id, toolCallId);
      if (!card) return gone();
      return NextResponse.json({ success: true, data: card }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      logger.error({ layer: "ai", event: "scribe:card_read_caught", summary: "reading a Scribe approval card failed", error });
      return fail(500, "INTERNAL_ERROR", "Couldn't load this request. Try again.");
    }
  });
}
