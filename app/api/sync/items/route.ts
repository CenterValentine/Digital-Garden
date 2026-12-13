/**
 * POST /api/sync/items?parentId=<finder id>&name=<finder name>&kind=folder|file
 *
 * Finder created a folder or a file (FILE-PROVIDER-SYNC-API D10, 1b create). A file's bytes
 * are the raw request body (≤ 4 MB — larger files take the presigned path); its type comes
 * from the Mac in `X-File-Type`. Answers like every write: the new item plus every item it
 * changed, in feed shape. `.dgnote` becomes a note; Finder's own dotfiles are refused with
 * `excluded`.
 */

import { noteNodeChange } from "@/extensions/live-demos/server/change-log";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { createFromFinder, INLINE_UPLOAD_MAX_BYTES } from "@/lib/domain/sync/create";
import { validRootIds } from "@/lib/domain/sync/feed";

export const dynamic = "force-dynamic";

const ROUTE_PATH = "/api/sync/items";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    const params = request.nextUrl.searchParams;
    const parentId = params.get("parentId");
    const name = params.get("name");
    const kind = params.get("kind");
    if (!parentId || !name || (kind !== "folder" && kind !== "file")) {
      return NextResponse.json({ error: "BAD_REQUEST", message: "parentId, name and kind are required" }, { status: 400 });
    }
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > INLINE_UPLOAD_MAX_BYTES) {
      return NextResponse.json({ error: "BAD_REQUEST", message: "too-large-for-inline-upload" }, { status: 413 });
    }

    const bytes = kind === "file" ? Buffer.from(await request.arrayBuffer()) : undefined;
    const scope = { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) };
    const outcome = await createFromFinder(scope, {
      parentId,
      name,
      kind,
      bytes,
      mimeType: request.headers.get("x-file-type") ?? undefined,
    });
    if (outcome.error) {
      return NextResponse.json({ error: outcome.error.code, message: outcome.error.message }, { status: outcome.error.status });
    }
    if (outcome.item) noteNodeChange(outcome.item.id, "finder"); // "last changed from Finder" when inside a demo
    return NextResponse.json({ item: outcome.item ?? null, items: outcome.items ?? [], deletions: outcome.deletions ?? [] });
  });
}
