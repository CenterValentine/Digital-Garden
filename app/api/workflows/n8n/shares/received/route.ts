/** GET /api/workflows/n8n/shares/received → { shares } flows shared with me that I can still open. */
import { NextResponse } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { listReceivedShares } from "@/extensions/workflows/server/n8n-share/service";
import { NO_STORE, shareRouteError } from "@/extensions/workflows/server/n8n-share/http";

export async function GET() {
  try {
    const session = await requireRole("member");
    return NextResponse.json({ shares: await listReceivedShares(session.user.id) }, { headers: NO_STORE });
  } catch (error) {
    return shareRouteError(error, "received_failed");
  }
}
