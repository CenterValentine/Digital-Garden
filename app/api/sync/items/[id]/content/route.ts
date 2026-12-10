/**
 * GET /api/sync/items/:id/content?version=<contentVersion>
 *
 * The bytes Finder downloads for one item (FILE-PROVIDER-SYNC-API.md D7). Files redirect to
 * a presigned storage URL; notes, databases, bookmarks, HTML and code render here.
 * A `<id>:contents` folder (or any non-UUID) is refused before it reaches a uuid query.
 * `version` is optional; when it no longer matches, 409 tells the extension to re-read the
 * feed rather than store bytes under the wrong version.
 */

import { noteNodeChange } from "@/extensions/live-demos/server/change-log";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { INLINE_UPLOAD_MAX_BYTES } from "@/lib/domain/sync/create";
import { saveFromFinder } from "@/lib/domain/sync/save";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { isUuid } from "@/lib/domain/sync/feed-logic";
import { validRootIds } from "@/lib/domain/sync/feed";
import { rememberNoteBase } from "@/lib/domain/sync/note-base";
import { isInSyncScope, renderForFinder } from "@/lib/domain/sync/render";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const principal = await verifySyncBearer(request.headers.get("authorization"));
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "not-a-content-id" }, { status: 400 });

  if (!(await isInSyncScope(id, principal.userId, validRootIds(principal.rootIds)))) {
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  }

  const rendered = await renderForFinder(id, principal.userId);
  if (rendered.kind === "missing") return NextResponse.json({ error: "not-found" }, { status: 404 });
  if (rendered.kind === "unsupported") return NextResponse.json({ error: "unsupported-type" }, { status: 415 });

  const wanted = request.nextUrl.searchParams.get("version");
  if (wanted && wanted !== rendered.version) {
    return NextResponse.json({ error: "version-mismatch", version: rendered.version }, { status: 409 });
  }

  const headers = { "X-Content-Version": rendered.version, "Cache-Control": "no-store" };
  if (rendered.kind === "redirect") {
    return NextResponse.redirect(rendered.url, { status: 302, headers });
  }
  // A note's download is the base of the Mac's next save (three-way merge, note-base.ts).
  if (rendered.contentType.startsWith("text/markdown")) await rememberNoteBase(id, rendered.version, rendered.body);
  return new NextResponse(rendered.body, {
    status: 200,
    headers: { ...headers, "Content-Type": rendered.contentType },
  });
}

/**
 * PUT /api/sync/items/:id/content?baseVersion=<contentVersion> — Finder saved this item.
 *
 * Raw bytes (≤ 4 MB) with the Mac's type in `X-File-Type`. A `.dgnote` merges block by block
 * into its note; other kinds replace when unchanged underneath — otherwise, and for any
 * conflict, both copies are kept (lib/domain/sync/save.ts). `refetch` tells the extension
 * the garden's bytes now differ from what it saved.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteTrace(request, { route: "/api/sync/items/[id]/content" }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: "not-a-content-id" }, { status: 400 });
    if (Number(request.headers.get("content-length") ?? 0) > INLINE_UPLOAD_MAX_BYTES) {
      return NextResponse.json({ error: "BAD_REQUEST", message: "too-large-for-inline-upload" }, { status: 413 });
    }
    const outcome = await saveFromFinder(
      { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) },
      {
        id,
        baseVersion: request.nextUrl.searchParams.get("baseVersion"),
        bytes: Buffer.from(await request.arrayBuffer()),
        mimeType: request.headers.get("x-file-type") ?? undefined,
      },
    );
    if (outcome.error) {
      return NextResponse.json({ error: outcome.error.code, message: outcome.error.message }, { status: outcome.error.status });
    }
    noteNodeChange(id, "finder");
    return NextResponse.json({
      item: outcome.item ?? null,
      items: outcome.items ?? [],
      deletions: outcome.deletions ?? [],
      refetch: outcome.refetch === true,
      conflictCopyId: outcome.conflictCopyId ?? null,
    });
  });
}
