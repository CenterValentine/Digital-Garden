/**
 * GET /n8n/enter?next=/workflow/<id>
 *
 * Where the gate Worker sends a browser that reaches n8n.<domain> without a
 * gate cookie (a bookmark, a pasted link). Signed in → straight back into n8n
 * with a fresh ticket. Signed out → sign in, then here again. Stays on the
 * same garden domain the n8n host belongs to (sessions are per domain).
 */
import { NextResponse, type NextRequest } from "next/server";

import { getSession } from "@/lib/infrastructure/auth/session";
import {
  buildN8nEntryUrl,
  N8nEntryError,
  requestGardenHost,
} from "@/extensions/workflows/server/n8n-access/entry";
import { safeN8nNext } from "@/extensions/workflows/server/n8n-access/ticket";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const next = safeN8nNext(request.nextUrl.searchParams.get("next"));
  const session = await getSession();
  if (!session) {
    const back = `/n8n/enter?next=${encodeURIComponent(next)}`;
    return NextResponse.redirect(new URL(`/sign-in?redirect=${encodeURIComponent(back)}`, request.url));
  }
  try {
    const { enterUrl } = await buildN8nEntryUrl({
      userId: session.user.id,
      role: session.user.role,
      gardenHost: requestGardenHost(request.headers),
      next,
    });
    const response = NextResponse.redirect(enterUrl);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    const message =
      error instanceof N8nEntryError ? error.message : "The workflow editor could not be opened.";
    return new NextResponse(message, { status: error instanceof N8nEntryError ? 403 : 502 });
  }
}
