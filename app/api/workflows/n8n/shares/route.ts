/**
 * n8n Flow sharing (N8N-FOR-USERS-PLAN D12), owner side.
 *   GET  ?contentId=<id>  → { shares }  the owner's live shares of one flow
 *   POST { contentId, level, recipientIds, reviewHash } → { shares }
 *        Shares the reviewed snapshot; 409 if the flow changed since the review.
 */
import { type NextRequest } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { errorResponse } from "@/extensions/workflows/server/http";
import { createShares, listSharesForFlow } from "@/extensions/workflows/server/n8n-share/service";
import { shareResponse, shareRouteError } from "@/extensions/workflows/server/n8n-share/http";

export async function GET(request: NextRequest) {
  try {
    const session = await requireRole("member");
    const contentId = request.nextUrl.searchParams.get("contentId") ?? "";
    return shareResponse(await listSharesForFlow(session.user.id, contentId), (shares) => ({ shares }));
  } catch (error) {
    return shareRouteError(error, "list_failed");
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole("member");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return errorResponse(400, "BAD_REQUEST", "Send JSON.");
    const result = await createShares(session.user.id, {
      contentId: typeof body.contentId === "string" ? body.contentId : "",
      level: body.level as "structure" | "settings",
      recipientIds: Array.isArray(body.recipientIds) ? body.recipientIds.filter((v): v is string => typeof v === "string") : [],
      reviewHash: typeof body.reviewHash === "string" ? body.reviewHash : "",
    });
    return shareResponse(result, (shares) => ({ shares }));
  } catch (error) {
    return shareRouteError(error, "create_failed");
  }
}
