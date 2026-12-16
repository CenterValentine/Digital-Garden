/**
 * Decide an approval (MCP-APPS-PLAN §3). Session-authed: the signed-in owner of
 * the record is the only one who can approve or decline it, and only by
 * POSTing from the garden's own page. There is no GET that decides, and no MCP
 * tool that does — a chat app unfurling the link must never approve anything.
 *
 * A missing record and someone else's record get the same answer, so this
 * endpoint can't be used to find out which ids exist.
 */

import { NextRequest, NextResponse } from "next/server";
import { withRouteTrace, logger } from "@/lib/core/logger";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { decideApprovalById } from "@/lib/domain/mcp/approvals";
import { DECISION_REFUSAL_COPY, UNAVAILABLE_COPY, isApprovalId } from "@/lib/domain/mcp/approvals-pure";

const ROUTE_PATH = "/api/approvals/[id]";

type Params = Promise<{ id: string }>;

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

export async function POST(request: NextRequest, { params }: { params: Params }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      // A cross-site page can't make a browser send application/json without a
      // preflight, and a browser tells us when a request is cross-site. Both
      // are checked, so the SameSite cookie is not the only thing standing here.
      if (request.headers.get("sec-fetch-site") === "cross-site") return fail(403, "FORBIDDEN", "Decide from your garden.");
      if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
        return fail(415, "UNSUPPORTED_MEDIA_TYPE", "Decide from your garden.");
      }
      const session = await getCurrentSession();
      if (!session) return fail(401, "UNAUTHORIZED", "Sign in to your garden to decide.");

      const { id } = await params;
      if (!isApprovalId(id)) return fail(404, "NOT_FOUND", UNAVAILABLE_COPY);
      const body = (await request.json().catch(() => null)) as { decision?: unknown } | null;
      const decision = body?.decision;
      if (decision !== "approve" && decision !== "decline") return fail(400, "VALIDATION_ERROR", 'decision must be "approve" or "decline".');

      const result = await decideApprovalById(id, session.user.id, decision);
      if (result.record) return NextResponse.json({ success: true, data: { state: result.record.state } });
      if (result.refusal === "unavailable") return fail(503, "UNAVAILABLE", "Approvals can't be recorded right now. Try again in a moment.");
      if (result.refusal === "expired" || result.refusal === "already-decided") return fail(409, "CONFLICT", DECISION_REFUSAL_COPY[result.refusal]);
      return fail(404, "NOT_FOUND", UNAVAILABLE_COPY);
    } catch (error) {
      logger.error({ layer: "auth", event: "approvals:decide_caught", summary: "deciding an approval failed", error });
      return fail(500, "INTERNAL_ERROR", "Couldn't record your decision. Try again.");
    }
  });
}
