/**
 * POST /api/sync/uploads/complete — finish a large-file upload: { token }.
 * The server verifies the object and computes its own checksum before making or saving
 * the file (lib/domain/sync/uploads.ts). Answers like every write, plus refetch/copy.
 */

import { noteNodeChange } from "@/extensions/live-demos/server/change-log";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { validRootIds } from "@/lib/domain/sync/feed";
import { completeUpload } from "@/lib/domain/sync/uploads";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: "/api/sync/uploads/complete" }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    if (typeof body?.token !== "string") return NextResponse.json({ error: "BAD_REQUEST", message: "token is required" }, { status: 400 });
    const outcome = await completeUpload({ ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) }, body.token);
    if (outcome.error) return NextResponse.json({ error: outcome.error.code, message: outcome.error.message }, { status: outcome.error.status });
    if (outcome.item) noteNodeChange(outcome.item.id, "finder");
    return NextResponse.json({
      item: outcome.item ?? null,
      items: outcome.items ?? [],
      deletions: outcome.deletions ?? [],
      refetch: outcome.refetch === true,
      conflictCopyId: outcome.conflictCopyId ?? null,
    });
  });
}
