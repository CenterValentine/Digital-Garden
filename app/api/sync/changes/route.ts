/**
 * GET /api/sync/changes?cursor=<seq.issuedAt>&seen=<counter token>
 *
 * The Finder change feed (FILE-PROVIDER-SYNC-API.md D4). Bearer: an MCP token with
 * `garden:sync`. When the "anything changed?" counter says nothing moved since `seen` and
 * we're outside the hot window, the answer comes from Redis alone and Postgres stays
 * asleep. An empty cursor pages through everything (the first enumeration).
 */

import { NextResponse, type NextRequest } from "next/server";
import { verifySyncBearer } from "@/lib/domain/sync/auth";
import { readSyncCounter, seedSyncCounter } from "@/lib/domain/sync/change-counter";
import {
  counterToken,
  decideFeed,
  decodeCursor,
  encodeCursor,
  isCursorExpired,
} from "@/lib/domain/sync/feed-logic";
import { readChangeFeed, validRootIds } from "@/lib/domain/sync/feed";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const principal = await verifySyncBearer(request.headers.get("authorization"));
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const now = Date.now();
  const rawCursor = request.nextUrl.searchParams.get("cursor");
  const seen = request.nextUrl.searchParams.get("seen");
  const cursor = decodeCursor(rawCursor, now);
  if (!cursor) return NextResponse.json({ error: "bad-cursor" }, { status: 400 });
  if (isCursorExpired(cursor, now)) {
    // The extension maps this to NSFileProviderError.syncAnchorExpired → full re-enumeration.
    return NextResponse.json({ error: "cursor-expired" }, { status: 410 });
  }

  const counter = await readSyncCounter();
  const decision = decideFeed(counter, seen, now);
  if (!decision.queryDb && cursor.seq !== "0") {
    return NextResponse.json({
      changed: false,
      cursor: rawCursor,
      token: decision.token,
      quietForMs: decision.quietForMs,
    });
  }

  const page = await readChangeFeed(
    { ownerId: principal.userId, rootIds: validRootIds(principal.rootIds) },
    cursor.seq,
    now,
  );

  let token = decision.token;
  let quietForMs = decision.quietForMs;
  if (!counter && page.lastChangedAtMs !== null) {
    // Recreate a missing counter so the next quiet poll can skip Postgres.
    await seedSyncCounter(page.lastChangedAtMs, now);
    const seeded = await readSyncCounter();
    token = seeded ? counterToken(seeded) : null;
    quietForMs = Math.max(0, now - page.lastChangedAtMs);
  }

  return NextResponse.json({
    changed: true,
    items: page.items,
    deletions: page.deletions,
    cursor: encodeCursor({ seq: page.nextSeq, issuedAtMs: now }),
    hasMore: page.hasMore,
    token,
    quietForMs,
  });
}
