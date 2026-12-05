/**
 * POST /api/auth/desktop/link — the owner confirmed "Link this Mac".
 *
 * Called by the /desktop/link page in the owner's own browser, with their
 * cookie session. Mints a single-use code bound to the app's PKCE challenge and
 * answers with the loopback URL the page sends the browser to. The code alone
 * grants nothing: /api/auth/desktop/exchange also needs the PKCE verifier,
 * which only the desktop app holds. See lib/domain/desktop/link.ts.
 */

import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { getCurrentSession } from "@/lib/infrastructure/auth/middleware";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting/service";
import {
  DESKTOP_LINK_CODE_PREFIX,
  loopbackCallbackUrl,
  parseDesktopLinkRequest,
} from "@/lib/domain/desktop/link";
import { DesktopLinkUnavailableError, storeDesktopLinkCode } from "@/lib/domain/desktop/link-store";

export const dynamic = "force-dynamic";

const ROUTE_PATH = "/api/auth/desktop/link";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    // Same-origin only. The cookie is SameSite=Lax and the body is JSON (so a
    // cross-site form can't send it), but an explicit Origin check costs nothing.
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin) {
      return NextResponse.json({ error: "FORBIDDEN", message: "cross-origin request" }, { status: 403 });
    }

    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = parseDesktopLinkRequest(body ?? {});
    if (!parsed.ok || !parsed.request) {
      return NextResponse.json({ error: "BAD_REQUEST", message: parsed.reason }, { status: 400 });
    }

    const limit = await consumeRateLimit({
      key: `desktop-link:${session.user.id}`,
      ...RATE_LIMITS.DESKTOP_LINKS_PER_HOUR,
    });
    if (!limit.ok) {
      return NextResponse.json(
        { error: "RATE_LIMITED", message: "Too many link attempts. Try again later." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const { challenge, state, port, deviceName } = parsed.request;
    const code = `${DESKTOP_LINK_CODE_PREFIX}${randomBytes(32).toString("hex")}`;
    try {
      await storeDesktopLinkCode(code, { userId: session.user.id, challenge, deviceName });
    } catch (error) {
      if (error instanceof DesktopLinkUnavailableError) {
        return NextResponse.json({ error: "UNAVAILABLE", message: error.message }, { status: 503 });
      }
      throw error;
    }

    return NextResponse.json({ redirectUrl: loopbackCallbackUrl(port, code, state) });
  });
}
