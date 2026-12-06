/**
 * GET /api/sync/changes?cursor=<seq.issuedAt>&seen=<counter token>
 * GET /api/sync/changes?seen=<counter token>&peek=1
 *
 * The Finder change feed (FILE-PROVIDER-SYNC-API.md D4). Bearer: an MCP token with
 * `garden:sync`. When the "anything changed?" counter says nothing moved since `seen` and
 * we're outside the hot window, the answer comes from Redis alone and Postgres stays
 * asleep. An empty cursor pages through everything (the first enumeration).
 *
 * `peek=1` is the Phase 2 helper's question — "should the extension look?" — answered from
 * the counter ALONE: `{ changed, token, quietForMs }`, never a page, never Postgres, and the
 * extension's cursor untouched. `changed` is true when the counter moved past `seen`, when
 * we're inside the hot window, or when there's no counter to ask (the extension's own pull
 * then reads Postgres once and re-seeds it).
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
  mayAnswerUnchanged,
} from "@/lib/domain/sync/feed-logic";
import { readChangeFeed, validRootIds } from "@/lib/domain/sync/feed";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const principal = await verifySyncBearer(request.headers.get("authorization"));
  if (!principal) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const now = Date.now();
  if (request.nextUrl.searchParams.get("peek") === "1") {
    const decision = decideFeed(await readSyncCounter(), request.nextUrl.searchParams.get("seen"), now);
    return NextResponse.json({ changed: decision.queryDb, token: decision.token, quietForMs: decision.quietForMs });
  }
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
  if (mayAnswerUnchanged(cursor, decision)) {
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
    cursor: encodeCursor({ seq: page.nextSeq, issuedAtMs: now, caughtUp: !page.hasMore }),
    hasMore: page.hasMore,
    token,
    quietForMs,
  });
}
