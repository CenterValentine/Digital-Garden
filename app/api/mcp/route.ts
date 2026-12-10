/**
 * The garden's MCP endpoint (MCP-DATABASE-REACH-PLAN §6, MCP-PLAN §3.1).
 *
 * Streamable HTTP, stateless, mounted here; the handler serves both the
 * 2026-07-28 protocol and 2025-era clients from one route. Bearer auth
 * through `withMcpAuth` with ONE verifier (`verifyMcpBearer`): a personal
 * access token from Settings → MCP and an OAuth-issued token (the garden's
 * own issuer, lib/domain/mcp/oauth/) are the same row. `proxy.ts` already
 * passes every `/api/` path through, so no session cookie is involved.
 *
 * Connect: Claude Code — `claude mcp add --transport http garden <origin>/api/mcp --header "Authorization: Bearer dgmcp_…"`.
 */

import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { withRouteTrace } from "@/lib/core/logger";
import { verifyMcpBearer } from "@/lib/domain/mcp/auth";
import { PROTECTED_RESOURCE_METADATA_PATH } from "@/lib/domain/mcp/oauth/discovery";
import { createGardenMcpServer, SERVER_INFO, SERVER_INSTRUCTIONS } from "@/lib/domain/mcp/server";

const handler = createMcpHandler(createGardenMcpServer, {
  serverInfo: { ...SERVER_INFO },
  instructions: SERVER_INSTRUCTIONS,
  capabilities: { tools: {}, resources: {}, prompts: {} },
});

// The challenge's `resource_metadata` URL is built from this constant, and the
// route at app/.well-known/oauth-protected-resource serves it —
// `pnpm mcp:oauth:check` fails if the two ever stop meeting.
const authed = withMcpAuth(handler, verifyMcpBearer, {
  required: true,
  resourceMetadataPath: PROTECTED_RESOURCE_METADATA_PATH,
});

// Every tool runs inside a trace, like every other API route: domain services
// open logger spans (trash, move, publish), and a span outside a trace throws.
// Without this, any MCP tool calling one of them failed with an internal error.
function traced(req: Request): Promise<Response> {
  return withRouteTrace(req, { route: "/api/mcp" }, () => authed(req));
}

export { traced as GET, traced as POST, traced as DELETE };
