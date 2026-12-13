/** POST /api/sync/demos/:id/builds/complete — finish publishing a desktop build (extensions/live-demos/server/sync-routes.ts). */

import type { NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { postBuildComplete, unlinked } from "@/extensions/live-demos/server/sync-routes";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withRouteTrace(request, { route: "/api/sync/demos/[id]/builds/complete" }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return unlinked();
    return postBuildComplete(request, context, principal);
  });
}
