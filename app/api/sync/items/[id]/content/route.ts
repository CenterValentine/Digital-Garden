/**
 * GET /api/sync/items/:id/content?version=<contentVersion>
 *
 * The bytes Finder downloads for one item (FILE-PROVIDER-SYNC-API.md D7). Files redirect to
 * a presigned storage URL; notes, databases, bookmarks, HTML and code render here.
 * A `<id>:contents` folder (or any non-UUID) is refused before it reaches a uuid query.
 * `version` is optional; when it no longer matches, 409 tells the extension to re-read the
 * feed rather than store bytes under the wrong version.
 */

import { NextResponse, type NextRequest } from "next/server";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { isUuid } from "@/lib/domain/sync/feed-logic";
import { validRootIds } from "@/lib/domain/sync/feed";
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
  return new NextResponse(rendered.body, {
    status: 200,
    headers: { ...headers, "Content-Type": rendered.contentType },
  });
}
