/**
 * GET /api/content/tree-signal — has this user's tree changed from outside the browser?
 *
 * Read by the web file tree (lib/features/content/use-outside-tree-changes.ts) while the
 * user is active. Answers from one Redis GET (lib/domain/sync/tree-signal.ts), never
 * Postgres beyond the session check every authenticated route already pays.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { readTreeSignal } from "@/lib/domain/sync/tree-signal";

export const dynamic = "force-dynamic";

export async function GET() {
  let userId: string;
  try {
    userId = (await requireAuth()).user.id;
  } catch {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ signal: await readTreeSignal(userId) }, { headers: { "Cache-Control": "no-store" } });
}
