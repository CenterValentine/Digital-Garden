/**
 * POST /api/workflows/n8n/shares/preview { contentId, level }
 *   → { title, projection, reviewHash }
 * Exactly what a recipient would see. The Share click must send reviewHash back.
 */
import { type NextRequest } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { errorResponse } from "@/extensions/workflows/server/http";
import { isShareLevel, previewShare } from "@/extensions/workflows/server/n8n-share/service";
import { shareResponse, shareRouteError, UUID } from "@/extensions/workflows/server/n8n-share/http";

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole("member");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const contentId = typeof body?.contentId === "string" ? body.contentId : "";
    if (!UUID.test(contentId)) return errorResponse(400, "BAD_REQUEST", "contentId must be a content id.");
    const level = body?.level ?? "structure";
    if (!isShareLevel(level)) return errorResponse(400, "BAD_REQUEST", "level must be structure or settings.");
    return shareResponse(await previewShare(session.user.id, contentId, level), (preview) => ({ ...preview }));
  } catch (error) {
    return shareRouteError(error, "preview_failed");
  }
}
