/**
 * GET /api/workflows/n8n/agent-edit?contentId=<id>
 *   → { stamp: { at, version } | null }
 *
 * The n8n Flow viewer polls this to learn that an assistant edited the flow
 * through MCP (n8n tells an open editor only about saves made in the editor,
 * never about API edits). Reads the garden's own database; n8n isn't called.
 */
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { errorResponse, handleRouteError } from "@/extensions/workflows/server/http";
import { readAgentEditStamp } from "@/extensions/workflows/server/engines/n8n/flow-edit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  try {
    const contentId = request.nextUrl.searchParams.get("contentId") ?? "";
    if (!UUID.test(contentId)) return errorResponse(400, "BAD_REQUEST", "contentId must be a content id.");
    const session = await requireRole("member");
    const stamp = await readAgentEditStamp(session.user.id, contentId);
    return NextResponse.json({ stamp }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Insufficient permissions")) {
      return errorResponse(403, "FORBIDDEN", "n8n Flows are available to members.");
    }
    return handleRouteError(error, "Failed to check the flow");
  }
}
