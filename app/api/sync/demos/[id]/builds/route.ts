/** POST /api/sync/demos/:id/builds — begin publishing a desktop build (extensions/live-demos/server/sync-routes.ts). */

import type { NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { postBuildBegin, unlinked } from "@/extensions/live-demos/server/sync-routes";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withRouteTrace(request, { route: "/api/sync/demos/[id]/builds" }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return unlinked();
    return postBuildBegin(request, context, principal);
  });
}
