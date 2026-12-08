/**
 * PATCH  /api/sync/items/:id — Finder renamed, moved, trashed or put back an item.
 * DELETE /api/sync/items/:id — Finder deleted an item permanently (only from its Trash).
 *
 * FILE-PROVIDER-SYNC-API.md D10. `:id` is a Finder id: a content UUID or `<uuid>:contents`.
 * Both answer with every item the write changed, in feed shape, so the extension applies
 * the whole change at once. The rules themselves are the web app's (lib/domain/sync/writes).
 */

import { noteNodeChange } from "@/extensions/live-demos/server/change-log";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { validRootIds } from "@/lib/domain/sync/feed";
import { applyItemChange, deleteItem, type ItemChange, type WriteOutcome } from "@/lib/domain/sync/writes";

export const dynamic = "force-dynamic";

const ROUTE_PATH = "/api/sync/items/[id]";

function reply(outcome: WriteOutcome) {
  if (outcome.error) {
    return NextResponse.json({ error: outcome.error.code, message: outcome.error.message }, { status: outcome.error.status });
  }
  return NextResponse.json({ item: outcome.item ?? null, items: outcome.items ?? [], deletions: outcome.deletions ?? [] });
}

function parseChange(body: unknown): ItemChange | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const change: ItemChange = {};
  if (b.name !== undefined) {
    if (typeof b.name !== "string") return null;
    change.name = b.name;
  }
  if (b.parentId !== undefined) {
    if (typeof b.parentId !== "string") return null;
    change.parentId = b.parentId;
  }
  if (b.trashed !== undefined) {
    if (typeof b.trashed !== "boolean") return null;
    change.trashed = b.trashed;
  }
  if (typeof b.baseMetadataVersion === "string") change.baseMetadataVersion = b.baseMetadataVersion;
  return change;
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    const { id } = await params;
    const change = parseChange(await request.json().catch(() => null));
    if (!change) return NextResponse.json({ error: "BAD_REQUEST", message: "Malformed change" }, { status: 400 });

    const scope = { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) };
    const outcome = await applyItemChange(scope, decodeURIComponent(id), change);
    if (!outcome.error) noteNodeChange(decodeURIComponent(id).replace(/:contents$/, ""), "finder");
    return reply(outcome);
  });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    const principal = await verifySyncBearer(request.headers.get("authorization"));
    if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

    const { id } = await params;
    const scope = { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) };
    return reply(await deleteItem(scope, decodeURIComponent(id)));
  });
}
