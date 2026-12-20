/**
 * MCP protocol gate (MCP-APPS-PLAN P0, §5.4): how the garden's MCP route is
 * actually served, with no database and no network. Run:
 *
 *   pnpm mcp:protocol:check
 *
 * It builds the route's own handler (GARDEN_HANDLER_OPTIONS, the object the route
 * passes to `createMcpHandler`) and connects the SDK's real client to it in
 * process, once per protocol era. Properties no type checker sees:
 *
 *   1. BOTH ERAS ARE SERVED. A 2026-07-28 client reaches us through
 *      `server/discover`; a 2025-era client through `initialize`. The garden's
 *      users are on both today (ChatGPT and Claude are 2025-era clients; the SDK's
 *      own client defaults to the 2025 handshake), so losing either is an outage.
 *   2. THE ERAS AGREE. The same tools, in the same order, come back from both.
 *   3. WE ADVERTISE ONLY WHAT WE SERVE. Capabilities are exactly tools,
 *      resources and prompts. `tasks` in particular is NOT advertised: SDK 2.3.1 has
 *      no runtime for `tasks/*` (Way B of §5.3 would be hand-built on the wire), and
 *      a client that sees the capability will use it.
 *   4. DISCOVERY IS COMPLETE. `server/discover` carries the server's name, the
 *      instructions and the modern version, so a client that never initializes
 *      still learns what the garden is.
 *   5. THE ROUTE SERVES THAT SAME CONFIG, behind a bearer token.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "mcp-handler";
import {
  createGardenMcpServer,
  GARDEN_HANDLER_OPTIONS,
  SERVER_INFO,
  SERVER_INSTRUCTIONS,
} from "@/lib/domain/mcp/server";

const ROOT = process.env.MCP_PROTOCOL_ROOT || process.cwd();

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

const handler = createMcpHandler(createGardenMcpServer, GARDEN_HANDLER_OPTIONS);
const inProcess: typeof fetch = (input, init) => handler(new Request(input as string, init));
const URL_ = new URL("http://localhost:3015/api/mcp");

async function connect(options?: ConstructorParameters<typeof Client>[1]) {
  const client = new Client({ name: "mcp-protocol-check", version: "0" }, options);
  const transport = new StreamableHTTPClientTransport(URL_, { fetch: inProcess });
  await client.connect(transport);
  const negotiated = (client as unknown as { _negotiatedProtocolVersion?: string })._negotiatedProtocolVersion;
  const tools = (await client.listTools()).tools.map((t) => t.name);
  return { client, negotiated, tools };
}

async function main() {
  // 1. Both eras.
  const legacy = await connect();
  check(/^2025-/.test(legacy.negotiated ?? ""), `a 2025-era client negotiates a 2025 version via initialize (got ${legacy.negotiated})`);
  check(legacy.tools.length > 0, "the 2025-era client lists tools");
  check(legacy.client.getServerVersion()?.name === SERVER_INFO.name, "initialize names the server");

  let modern: Awaited<ReturnType<typeof connect>> | null = null;
  try {
    modern = await connect({ versionNegotiation: { mode: { pin: "2026-07-28" } } });
  } catch (error) {
    check(false, `a 2026-07-28 client connects through server/discover (${(error as Error).message.slice(0, 120)})`);
  }
  if (modern) {
    check(modern.negotiated === "2026-07-28", `the 2026-07-28 client negotiates 2026-07-28 (got ${modern.negotiated})`);

    // 2. The eras agree.
    check(JSON.stringify(modern.tools) === JSON.stringify(legacy.tools), "both eras list the same tools in the same order");

    // 3. Only what we serve.
    const caps = Object.keys(modern.client.getServerCapabilities() ?? {}).sort();
    check(JSON.stringify(caps) === JSON.stringify(["prompts", "resources", "tools"]), `capabilities are exactly prompts, resources, tools (got ${caps.join(", ")})`);
    const legacyCaps = Object.keys(legacy.client.getServerCapabilities() ?? {}).sort();
    check(JSON.stringify(legacyCaps) === JSON.stringify(["prompts", "resources", "tools"]), `2025-era capabilities are the same three (got ${legacyCaps.join(", ")})`);
    check(!("tasks" in (modern.client.getServerCapabilities() ?? {})), "tasks is not advertised (no SDK runtime for tasks/*)");

    // 4. Discovery is complete.
    const discovered = await modern.client.discover();
    check(discovered.supportedVersions.includes("2026-07-28"), "server/discover offers 2026-07-28");
    check(discovered.instructions === SERVER_INSTRUCTIONS, "server/discover carries the full instructions");
    const identity = (discovered._meta as Record<string, { name?: string }> | undefined)?.["io.modelcontextprotocol/serverInfo"];
    check(identity?.name === SERVER_INFO.name, "server/discover names the server");
  }

  // 5. The route serves that config, behind a bearer token.
  const route = readFileSync(join(ROOT, "app/api/mcp/route.ts"), "utf8");
  check(/createMcpHandler\(\s*createGardenMcpServer\s*,\s*GARDEN_HANDLER_OPTIONS\s*\)/.test(route), "the route serves GARDEN_HANDLER_OPTIONS (the config this gate tested)");
  check(/withMcpAuth\([^)]*verifyMcpBearer[^)]*\{[^}]*required:\s*true/.test(route.replace(/\s+/g, " ")), "the route requires a bearer token through verifyMcpBearer");

  if (failures > 0) {
    console.error(`\nmcp:protocol:check — ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("mcp:protocol:check — both protocol eras served and in agreement, only real capabilities advertised, discovery complete");
  process.exit(0);
}

main().catch((error) => {
  console.error("mcp:protocol:check crashed:", error);
  process.exit(1);
});
