/**
 * The tool list as THIS token sees it. The SDK builds the list; this trims it:
 * tools the token was not granted are left out (`tool-grants.ts` says why and
 * what still guards them), and each schema drops `$schema`, which only repeats
 * the protocol's default dialect.
 *
 * The SDK has no hook for a per-request list and installs its own handler in the
 * `McpServer` constructor, so that handler is looked up and wrapped. The lookup
 * is a protected accessor: if an SDK upgrade moves it, the full list is served (each
 * tool still checks its grant) and `mcp:protocol:check` fails.
 */

import type { ListToolsResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { principalFrom } from "./auth";
import { toolIsGranted } from "./tool-grants";

type ListHandler = (request: unknown, ctx: ServerContext) => ListToolsResult | Promise<ListToolsResult>;

/** `granted` null = no token on the request (the in-process gates): the whole list. */
export function trimToolList(result: ListToolsResult, granted: readonly string[] | null): ListToolsResult {
  const tools = granted ? result.tools.filter((tool) => toolIsGranted(tool.name, granted)) : result.tools;
  return {
    ...result,
    tools: tools.map((tool) => {
      const { $schema: _dialect, ...inputSchema } = tool.inputSchema as typeof tool.inputSchema & { $schema?: string };
      return { ...tool, inputSchema } as typeof tool;
    }),
  };
}

export function tailorToolList(server: McpServer): void {
  const target = server.server as unknown as {
    _getRequestHandler?: (method: string) => ListHandler | undefined;
    setRequestHandler: (method: string, handler: ListHandler) => void;
  };
  const listAll = target._getRequestHandler?.("tools/list");
  if (!listAll) return;
  target.setRequestHandler("tools/list", async (request, ctx) =>
    trimToolList(await listAll(request, ctx), principalFrom(ctx.http?.authInfo)?.token.capabilities ?? null)
  );
}
