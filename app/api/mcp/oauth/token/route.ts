/**
 * OAuth token endpoint (authorization_code + PKCE, public clients) — the
 * `token_endpoint` in /.well-known/oauth-authorization-server. A successful
 * exchange mints an McpToken row (`issuedVia: "oauth"`) carrying exactly what
 * the owner granted on the consent screen; the MCP route then verifies it
 * like any personal access token.
 */

import { NextRequest, NextResponse, after } from "next/server";
import OAuth2Server from "@node-oauth/oauth2-server";
import { withRouteTrace, logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { sendAppConnectedEmail } from "@/lib/domain/account-mail";
import { OAUTH_API_CORS_HEADERS } from "@/lib/domain/mcp/oauth/discovery";
import { isOAuthError, mcpOAuthServer, toOAuthRequest } from "@/lib/domain/mcp/oauth/server";

const ROUTE_PATH = "/api/mcp/oauth/token";

function reply(response: OAuth2Server.Response, fallbackStatus: number) {
  return NextResponse.json(response.body ?? {}, {
    status: response.status && response.status !== 200 ? response.status : fallbackStatus,
    headers: {
      ...OAUTH_API_CORS_HEADERS,
      ...(response.headers ?? {}),
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

/**
 * Security notice (OUTBOUND-EMAIL-PLAN.md #4). Sent here, not at consent: until
 * the app has a token nothing is connected, and an app that fails after the
 * approval (LM Studio 0.4.32, 2026-12-26) must not be announced as connected.
 */
async function announceConnectedApp(userId: string, appName: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, username: true } });
  if (user) await sendAppConnectedEmail(user, appName, "oauth");
}

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    const raw = await request.text();
    const body = Object.fromEntries(new URLSearchParams(raw));
    const oauthRequest = toOAuthRequest(request, body, Buffer.byteLength(raw));
    const oauthResponse = new OAuth2Server.Response();
    try {
      const token = await mcpOAuthServer.token(oauthRequest, oauthResponse);
      logger.info({ layer: "auth", event: "mcp_oauth:token_issued", summary: "MCP OAuth token issued" });
      const appName = typeof token.client.name === "string" && token.client.name ? token.client.name : "An MCP client";
      after(() => announceConnectedApp(String(token.user.id), appName));
      return reply(oauthResponse, 200);
    } catch (error) {
      if (isOAuthError(error)) {
        return reply(oauthResponse, error.code || 400);
      }
      logger.error({ layer: "auth", event: "mcp_oauth:token_caught", summary: "token exchange failed", error });
      return NextResponse.json(
        { error: "server_error", error_description: "Token exchange failed." },
        { status: 500, headers: OAUTH_API_CORS_HEADERS }
      );
    }
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_API_CORS_HEADERS });
}
