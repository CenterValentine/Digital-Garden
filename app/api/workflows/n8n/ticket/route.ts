/**
 * POST /api/workflows/n8n/ticket  { next?: "/workflow/<id>" }
 *   → { enterUrl, managed }  (member and above; 60-second, single-use ticket)
 *
 * The viewer frame loads `enterUrl`. Same-origin only: the browser's Origin
 * must be the host it called, so another site can't mint a ticket.
 */
import { NextResponse, type NextRequest } from "next/server";

import { logger } from "@/lib/core/logger";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { errorResponse, handleRouteError } from "@/extensions/workflows/server/http";
import {
  buildN8nEntryUrl,
  N8nEntryError,
  requestGardenHost,
} from "@/extensions/workflows/server/n8n-access/entry";
import { N8nAccountError } from "@/extensions/workflows/server/n8n-access/account";
import { isN8nOffline } from "@/extensions/workflows/server/engines/n8n/client";

export async function POST(request: NextRequest) {
  try {
    const gardenHost = requestGardenHost(request.headers);
    const origin = request.headers.get("origin");
    let originHost = "";
    try {
      originHost = origin ? new URL(origin).host : "";
    } catch {
      originHost = "";
    }
    if (!originHost || originHost !== gardenHost) {
      return errorResponse(403, "FORBIDDEN", "Cross-site ticket requests are refused.");
    }
    const session = await requireRole("member");
    const body = (await request.json().catch(() => ({}))) as { next?: unknown };
    const { enterUrl, managed } = await buildN8nEntryUrl({
      userId: session.user.id,
      role: session.user.role,
      gardenHost,
      next: typeof body.next === "string" ? body.next : null,
    });
    return NextResponse.json({ enterUrl, managed }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof N8nEntryError) {
      return errorResponse(error.code === "not_member" ? 403 : 409, error.code.toUpperCase(), error.message);
    }
    if (error instanceof Error && error.message.startsWith("Insufficient permissions")) {
      return errorResponse(403, "FORBIDDEN", "n8n Flows are available to members. Ask the owner for access.");
    }
    if (isN8nOffline(error)) {
      return errorResponse(
        503,
        "N8N_UNAVAILABLE",
        "n8n Flows aren't available right now. Contact the garden's admin."
      );
    }
    if (error instanceof N8nAccountError) {
      // Details (n8n's own error text) go to the server log, not the browser.
      logger.error({
        layer: "route",
        event: "workflows_n8n:ticket_setup_failed",
        summary: error.message.slice(0, 300),
        attrs: { code: error.code },
      });
      return errorResponse(502, "N8N_SETUP_FAILED", "Your workflow editor account could not be prepared. Try again shortly.");
    }
    return handleRouteError(error, "Failed to open the workflow editor");
  }
}
