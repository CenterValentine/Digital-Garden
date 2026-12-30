import "server-only";

/**
 * The garden's MCP tools, for Scribe: the same server outside apps use, run in
 * this process. No network hop and no saved token; the identity is the
 * signed-in user, built here from their session.
 *
 * A tool added or fixed for MCP reaches Scribe with no work here. It arrives
 * behind a card until it is labelled in tool-risk.ts.
 *
 * Each call gets its own client, so "the user approved this" can only ever
 * describe the one call it was said about.
 */

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { jsonSchema, tool, type Tool } from "ai";
import { createMcpHandler } from "mcp-handler";
import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { createGardenMcpServer, GARDEN_HANDLER_OPTIONS } from "@/lib/domain/mcp/server";
import type { McpPrincipal } from "@/lib/domain/mcp/auth";
import { MCP_CAPABILITIES } from "@/lib/domain/mcp/capabilities";
import type { ExtraMenu, ToolMenuEntry } from "@/lib/domain/ai/tools/menu";
import { SCRIBE_ALWAYS_LOADED, SCRIBE_LEFT_OUT } from "./tool-risk";
import type { GuardedOptions } from "./guard";

/** Never dialled: the transport's `fetch` hands the request to the handler. */
const IN_PROCESS_URL = "http://scribe.invalid/api/mcp";

export interface ScribeMcpContext {
  userId: string;
  /** This deployment's own origin, for the links tools print. */
  origin: string;
}

export function scribePrincipal(ctx: ScribeMcpContext, approvedByHost = false): McpPrincipal {
  const now = new Date().toISOString();
  return {
    userId: ctx.userId,
    origin: ctx.origin,
    approvedByHost,
    token: {
      id: "scribe",
      name: "Scribe",
      tokenPrefix: "scribe",
      // Scribe is the user: what it may DO is decided per call by the guard.
      capabilities: [...MCP_CAPABILITIES],
      rootIds: [],
      allChats: true,
      readTokenCap: null,
      dailyCallCap: null,
      issuedVia: "scribe",
      createdAt: now,
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

async function connect(ctx: ScribeMcpContext, approvedByHost: boolean): Promise<Client> {
  const handler = createMcpHandler(createGardenMcpServer, GARDEN_HANDLER_OPTIONS);
  const principal = scribePrincipal(ctx, approvedByHost);
  const inProcess: typeof fetch = (input, init) =>
    handler(
      Object.assign(new Request(input as string, init), {
        auth: { token: "scribe", clientId: "scribe", scopes: [...principal.token.capabilities], extra: { principal } },
      }),
    );
  const client = new Client({ name: "scribe", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(IN_PROCESS_URL), { fetch: inProcess }));
  return client;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Clickable links for the items a result names. Scribe shows every located
 * thing as a link, and the tool writes it so the model doesn't have to.
 */
async function linkLines(userId: string, text: string): Promise<string> {
  const ids = [...new Set(text.match(UUID) ?? [])].slice(0, 40);
  if (ids.length === 0) return "";
  const nodes = await prisma.contentNode.findMany({
    where: { id: { in: ids }, ownerId: userId, deletedAt: null },
    select: { id: true, title: true },
  });
  return nodes.length === 0 ? "" : `\n\nLinks (copy exactly):\n${nodes.map((n) => `→ @[${n.title}](${n.id})`).join("\n")}`;
}

interface McpResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

async function call(ctx: ScribeMcpContext, name: string, args: unknown, approved: boolean): Promise<string> {
  let client: Client | undefined;
  try {
    client = await connect(ctx, approved);
    const result = (await client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> })) as McpResult;
    const text = (result.content ?? [])
      .map((part) => (part.type === "text" ? part.text ?? "" : ""))
      .filter(Boolean)
      .join("\n");
    if (result.isError) return text || `${name} failed.`;
    return text + (await linkLines(ctx.userId, text));
  } catch (error) {
    logger.warn({ layer: "ai", event: "scribe:mcp_call_failed", summary: `${name} failed`, error });
    return `${name} failed: ${error instanceof Error ? error.message : "unknown error"}. Nothing is confirmed to have changed.`;
  } finally {
    await client?.close().catch(() => undefined);
  }
}

/** The bridged tools, ready to be guarded. */
export async function scribeMcpTools(ctx: ScribeMcpContext): Promise<Record<string, Tool>> {
  const client = await connect(ctx, false);
  try {
    const { tools } = await client.listTools();
    const out: Record<string, Tool> = {};
    for (const listed of tools) {
      if (listed.name in SCRIBE_LEFT_OUT) continue;
      out[listed.name] = tool({
        description: listed.description ?? listed.name,
        inputSchema: jsonSchema(listed.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (args: unknown, options) =>
          call(ctx, listed.name, args, (options as unknown as GuardedOptions).scribeApproved === true),
      });
    }
    return out;
  } finally {
    await client.close().catch(() => undefined);
  }
}

/**
 * Summon-menu lines for the bridged tools that aren't loaded up front, taken
 * from each tool's own description so a new MCP tool appears without work here.
 */
export function scribeMenuLines(tools: Record<string, Tool>): ExtraMenu {
  const lines: Record<string, ToolMenuEntry> = {};
  for (const [name, entry] of Object.entries(tools)) {
    if (SCRIBE_ALWAYS_LOADED.includes(name)) continue;
    const first = String(entry.description ?? name).split(/(?<=[.!?])\s|\n/)[0].trim();
    lines[name] = { family: "garden", selectWhen: first.length > 110 ? `${first.slice(0, 107)}…` : first };
  }
  return lines;
}
