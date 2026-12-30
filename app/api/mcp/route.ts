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
import { probeMcpRequest } from "@/lib/domain/mcp/chat-provenance-probe";
import { currentChatIdentity, readChatIdentity, runWithChatIdentity } from "@/lib/domain/chat-provenance/request-context";
import { stampChatProvenance } from "@/lib/domain/chat-provenance/store";
import { runWithEditObserver, type ItemEdit } from "@/lib/domain/mcp/edit-observer";
import { PROTECTED_RESOURCE_METADATA_PATH } from "@/lib/domain/mcp/oauth/discovery";
import { createGardenMcpServer, GARDEN_HANDLER_OPTIONS } from "@/lib/domain/mcp/server";

// The same options object `pnpm mcp:protocol:check` serves in-process.
const handler = createMcpHandler(createGardenMcpServer, GARDEN_HANDLER_OPTIONS);

// The challenge's `resource_metadata` URL is built from this constant, and the
// route at app/.well-known/oauth-protected-resource serves it —
// `pnpm mcp:oauth:check` fails if the two ever stop meeting.
const bearerAuthed = withMcpAuth(handler, verifyMcpBearer, {
  required: true,
  resourceMetadataPath: PROTECTED_RESOURCE_METADATA_PATH,
});

// CHAT-PROVENANCE-PLAN: which chat is calling, read from the client's own request
// metadata (never from the model) before the handler runs, and carried to the tool
// wrappers in an AsyncLocalStorage. Read on a clone, so the handler's body is
// untouched. The P4-0 probe (off unless CHAT_PROVENANCE_PROBE=1) also works on a clone.
// The server announces each successful edit; this route is what records it. The
// stamp is not awaited and never fails the call.
const stampEdit = (edit: ItemEdit) => void stampChatProvenance({ ...edit, identity: currentChatIdentity() });

async function authed(req: Request): Promise<Response> {
  const identity = await readChatIdentity(req);
  probeMcpRequest(req);
  return runWithChatIdentity(identity, () => runWithEditObserver(stampEdit, () => bearerAuthed(req)));
}

// Every tool runs inside a trace, like every other API route: domain services
// open logger spans (trash, move, publish), and a span outside a trace throws.
// Without this, any MCP tool calling one of them failed with an internal error.
function traced(req: Request): Promise<Response> {
  return withRouteTrace(req, { route: "/api/mcp" }, () => authed(req));
}

export { traced as GET, traced as POST, traced as DELETE };
