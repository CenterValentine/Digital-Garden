/**
 *   GET    → { share } open a shared flow (recipient reads are logged)
 *   DELETE → { revoked: true } the owner stops sharing
 * Anything not yours to see answers 404, whatever the reason.
 */
import { type NextRequest } from "next/server";

import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { readShare, revokeShare } from "@/extensions/workflows/server/n8n-share/service";
import { shareResponse, shareRouteError } from "@/extensions/workflows/server/n8n-share/http";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const session = await requireRole("member");
    const { id } = await params;
    return shareResponse(await readShare(session.user.id, id, "app"), (share) => ({ share }));
  } catch (error) {
    return shareRouteError(error, "read_failed");
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const session = await requireRole("member");
    const { id } = await params;
    return shareResponse(await revokeShare(session.user.id, id), (value) => ({ ...value }));
  } catch (error) {
    return shareRouteError(error, "revoke_failed");
  }
}
