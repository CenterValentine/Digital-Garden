/**
 * POST /api/auth/desktop/exchange — the desktop app redeems a link code.
 *
 * Called by the Electron MAIN process (not a browser), so there is no cookie and
 * no CORS: the credential is `code` + `verifier`. The code is single-use (GETDEL)
 * and PKCE-bound, so an intercepted code is useless without the verifier, which
 * never left the app.
 *
 * Returns two credentials, both revocable:
 *   - `session`: a normal 7-day web session (renewed on use), which the app
 *     writes into its persist:garden cookie jar for its window.
 *   - `syncToken`: a `garden:sync` MCP token for the Finder extension, which
 *     the app hands to `garden-fp --configure` on stdin. Listed and revocable in
 *     Settings → MCP (issuedVia "desktop").
 *
 * The session and token are minted only after the code AND the verifier check
 * out. A failed PKCE check still burns the code, so a guessed verifier gets no
 * second try.
 */

import { NextResponse, type NextRequest } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { createSessionRecord } from "@/lib/infrastructure/auth/session";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting/service";
import { createMcpTokenRecord } from "@/lib/domain/mcp/tokens";
import {
  desktopDeviceGrant,
  isDesktopLinkCode,
  isPkceVerifier,
  verifyPkce,
} from "@/lib/domain/desktop/link";
import { DesktopLinkUnavailableError, takeDesktopLinkCode } from "@/lib/domain/desktop/link-store";

export const dynamic = "force-dynamic";

const ROUTE_PATH = "/api/auth/desktop/exchange";

function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

const invalidGrant = () =>
  NextResponse.json({ error: "invalid_grant", message: "The link code is invalid, expired, or already used." }, { status: 400 });

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    const limit = await consumeRateLimit({
      key: `desktop-exchange-ip:${clientIp(request)}`,
      ...RATE_LIMITS.DESKTOP_EXCHANGES_PER_IP_HOUR,
    });
    if (!limit.ok) {
      return NextResponse.json(
        { error: "RATE_LIMITED" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const code = body?.code;
    const verifier = body?.verifier;
    if (!isDesktopLinkCode(code) || !isPkceVerifier(verifier)) return invalidGrant();

    let pending;
    try {
      pending = await takeDesktopLinkCode(code);
    } catch (error) {
      if (error instanceof DesktopLinkUnavailableError) {
        return NextResponse.json({ error: "UNAVAILABLE", message: error.message }, { status: 503 });
      }
      throw error;
    }
    if (!pending || !verifyPkce(verifier, pending.challenge)) return invalidGrant();

    const grant = desktopDeviceGrant(pending.deviceName);
    const { token: sessionToken, data } = await createSessionRecord(pending.userId);
    const sync = await createMcpTokenRecord(pending.userId, {
      name: grant.name,
      capabilities: grant.capabilities,
      rootIds: grant.rootIds,
      issuedVia: "desktop",
      expiresAt: grant.expiresAt ? grant.expiresAt.toISOString() : undefined,
    });

    return NextResponse.json(
      {
        session: { token: sessionToken, expiresAt: data.expiresAt.toISOString() },
        syncToken: sync.token,
        user: { id: data.user.id, email: data.user.email },
      },
      // Credentials in the body: never cache.
      { headers: { "Cache-Control": "no-store" } }
    );
  });
}
