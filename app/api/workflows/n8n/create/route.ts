import { NextRequest, NextResponse } from "next/server";

import { withRouteTrace } from "@/lib/core/logger";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { createNativeN8nFlow } from "@/extensions/workflows/server/engines/n8n/native";
import { errorResponse, handleRouteError } from "@/extensions/workflows/server/http";
import { isN8nOffline } from "@/extensions/workflows/server/engines/n8n/client";

const ROUTE_PATH = "/api/workflows/n8n/create";

/**
 * Create an "n8n Flow" — a workflow authored in n8n's own editor, linked from a
 * DG ContentNode. Session-authed, `member` and above only: an n8n account can
 * run code on the home server, and sign-up is open (new accounts are `guest`).
 * Returns the new content id + a deep link to the n8n editor.
 */
export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await requireRole("member");
      const body = (await request.json().catch(() => ({}))) as {
        parentId?: unknown;
        title?: unknown;
      };
      const result = await createNativeN8nFlow(session.user.id, {
        parentId: typeof body.parentId === "string" ? body.parentId : null,
        title: typeof body.title === "string" ? body.title : undefined,
      });
      return NextResponse.json({ success: true, data: result }, { status: 201 });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Insufficient permissions")) {
        return errorResponse(
          403,
          "FORBIDDEN",
          "n8n Flows are available to members. Ask the owner for access."
        );
      }
      if (isN8nOffline(error)) {
        return errorResponse(
          503,
          "N8N_UNAVAILABLE",
          "n8n Flows aren't available right now. Contact the garden's admin."
        );
      }
      return handleRouteError(error, "Failed to create n8n flow");
    }
  });
}
