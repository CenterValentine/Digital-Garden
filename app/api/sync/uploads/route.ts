/**
 * POST /api/sync/uploads — begin a large-file upload from Finder (lib/domain/sync/uploads.ts).
 * Body: { op: "create" | "save", target, name?, baseVersion?, size, mimeType? }.
 * Answers a presigned PUT and a signed token for /api/sync/uploads/complete.
 */

import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { validRootIds } from "@/lib/domain/sync/feed";
import { beginUpload } from "@/lib/domain/sync/uploads";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: "/api/sync/uploads" }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || (body.op !== "create" && body.op !== "save") || typeof body.target !== "string" || typeof body.size !== "number") {
      return NextResponse.json({ error: "BAD_REQUEST", message: "op, target and size are required" }, { status: 400 });
    }
    const outcome = await beginUpload(
      { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) },
      {
        op: body.op,
        target: body.target,
        name: typeof body.name === "string" ? body.name : undefined,
        baseVersion: typeof body.baseVersion === "string" ? body.baseVersion : null,
        size: body.size,
        mimeType: typeof body.mimeType === "string" ? body.mimeType : undefined,
      },
    );
    if (outcome.error) return NextResponse.json({ error: outcome.error.code, message: outcome.error.message }, { status: outcome.error.status });
    return NextResponse.json(outcome.upload);
  });
}
