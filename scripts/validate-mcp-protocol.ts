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
 *   6. A TOKEN SEES ONLY THE TOOLS IT WAS GRANTED, in both eras, while calling a
 *      hidden one still answers with the grant it needs (clients cache lists).
 *   7. THE LISTING STAYS SMALL. Every definition is sent with every request of a
 *      user's chat. It had grown to 97,000 characters (~22,000 tokens) by
 *      2026-12-26, a fifth of it one tool's attribute catalog.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "mcp-handler";
import { DEFAULT_MCP_CAPABILITIES, MCP_CAPABILITIES } from "@/lib/domain/mcp/capabilities";
import { TOOL_GRANTS, toolIsGranted } from "@/lib/domain/mcp/tool-grants";
import { blockGuide, blockTypeNames } from "@/lib/domain/mcp/tools/files";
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

/** The same handler as a token holder reaches it: `withMcpAuth` puts the verified identity on `req.auth`. */
function asToken(capabilities: readonly string[]): typeof fetch {
  const principal = { userId: "gate", token: { id: "gate", name: "gate", capabilities, rootIds: [] }, origin: "http://localhost:3015" };
  return (input, init) =>
    handler(Object.assign(new Request(input as string, init), { auth: { token: "gate", clientId: "gate", scopes: [...capabilities], extra: { principal } } }));
}

/**
 * Ceilings in characters of tools/list JSON (~4.4 per token), a little above today's size.
 * Over one? First cut words that repeat the schema or another tool, or move detail
 * into the tool's result. Raise a ceiling only for a tool that earns its place.
 */
// 64_000 → 69_000 (2026-12-30): three flashcard library tools (#413, #414) and
// the two review tools. Each is listed only to a token granted a flashcard
// permission; the read-only listing below is unchanged.
// 69_000 → 73_000 (2026-12-30): create, edit and delete for flashcards, listed
// only to a token granted a flashcard permission.
// 73_000 → 74_000 (2026-12-31): the note editor's three tools (about 3,100
// characters), listed only to a token that may write files.
const LISTING_MAX_CHARS = 74_000;
const READ_ONLY_LISTING_MAX_CHARS = 20_000;
const TOOL_MAX_CHARS = 5_500;
// 6_500 → 6_800 (#365, 2026-12-30): the tools-first / browser-only-for-a-step
// rule went in as the second line, for clients that show only a prefix. Every
// other line is pinned by a phrase gate, so it was not paid for by cuts.
// 7_100 → 7_000 (2027-01-02): #366 and the chat note editor each added a rule. Repeated words
// were cut from other lines to fit both, so this came down. Cut before raising it again.
const INSTRUCTIONS_MAX_CHARS = 7_000;

async function connect(options?: ConstructorParameters<typeof Client>[1], fetchAs: typeof fetch = inProcess) {
  const client = new Client({ name: "mcp-protocol-check", version: "0" }, options);
  const transport = new StreamableHTTPClientTransport(URL_, { fetch: fetchAs });
  await client.connect(transport);
  const negotiated = (client as unknown as { _negotiatedProtocolVersion?: string })._negotiatedProtocolVersion;
  const listed = (await client.listTools()).tools;
  return { client, negotiated, listed, tools: listed.map((t) => t.name) };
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

    // Nothing is ever pushed, so no client may be left waiting for it.
    const advertised = (modern.client.getServerCapabilities() ?? {}) as Record<string, { listChanged?: boolean }>;
    check(["prompts", "resources", "tools"].every((name) => advertised[name]?.listChanged === false), "no list-change notices are advertised (nothing sends them)");
    let refused = false;
    try {
      await (await modern.client.listen({ toolsListChanged: true })).close();
    } catch {
      refused = true;
    }
    check(refused, "subscriptions/listen is refused at once (an accepted one stays open until the function times out)");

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

  // 6. Each token's own list.
  const all = legacy.tools;
  const MODERN = { versionNegotiation: { mode: { pin: "2026-07-28" } } };
  const grantSets = [[...DEFAULT_MCP_CAPABILITIES], ["garden:read", "garden:demos"], ["garden:read", "garden:organize"], [...MCP_CAPABILITIES]];
  let readOnlyChars = 0;
  for (const caps of grantSets) {
    for (const options of [undefined, MODERN]) {
      const mine = await connect(options as ConstructorParameters<typeof Client>[1], asToken(caps));
      const want = all.filter((name) => toolIsGranted(name, caps));
      check(JSON.stringify(mine.tools) === JSON.stringify(want), `${options ? "2026" : "2025"} era, ${caps.length} grant(s): exactly the granted tools are listed (want ${want.length}, got ${mine.tools.length})`);
      if (caps.length === 1) {
        readOnlyChars = JSON.stringify(mine.listed).length;
        const hidden = Object.keys(TOOL_GRANTS).filter((name) => mine.tools.includes(name));
        check(hidden.length === 0 && mine.tools.includes("garden_read") && mine.tools.includes("search"), `a read-only token sees the read tools and nothing that needs a grant (${hidden.join(", ")})`);
        const refused = await mine.client.callTool({ name: "garden_move_items", arguments: { items: ["x"], userRequest: "gate" } });
        check(refused.isError === true && /garden:organize/.test(JSON.stringify(refused.content)), "calling a tool the list left out still answers with the grant it needs");
      }
    }
  }
  check(!toolIsGranted("garden_demo_run", ["garden:read", "garden:demos"]), "a tool that needs two grants is not listed with one");
  check(all.length === legacy.listed.length && legacy.listed.every((t) => !("$schema" in t.inputSchema)), "no schema repeats the default dialect");

  // 7. Size.
  const total = JSON.stringify(legacy.listed).length;
  check(total <= LISTING_MAX_CHARS, `the full listing is ${total} characters (ceiling ${LISTING_MAX_CHARS})`);
  check(readOnlyChars > 0 && readOnlyChars <= READ_ONLY_LISTING_MAX_CHARS, `a read-only token's listing is ${readOnlyChars} characters (ceiling ${READ_ONLY_LISTING_MAX_CHARS})`);
  for (const t of legacy.listed) check(JSON.stringify(t).length <= TOOL_MAX_CHARS, `${t.name} is ${JSON.stringify(t).length} characters (ceiling ${TOOL_MAX_CHARS} per tool)`);
  // #365: some clients show only the start of the instructions, so the
  // routing rule (these tools first; a browser only for the one step none of
  // them does, said aloud) must sit in that prefix.
  const prefix = SERVER_INSTRUCTIONS.slice(0, 500);
  check(
    /these tools first/.test(prefix) && /browser only for a step no tool here does/.test(prefix) && /which step and why before switching/.test(prefix),
    "the tools-first routing rule is in the first 500 characters of the instructions",
  );
  check(SERVER_INSTRUCTIONS.length <= INSTRUCTIONS_MAX_CHARS, `the server instructions are ${SERVER_INSTRUCTIONS.length} characters (ceiling ${INSTRUCTIONS_MAX_CHARS})`);

  // The block catalog left the listing; it must be one call away, in MCP's own terms.
  const guide = blockGuide("featureList") ?? "";
  check(/items \(.*icon/.test(guide), "a block's guide carries its attributes and their shapes");
  check(!/content` array/.test(blockGuide("columns") ?? "content` array") && /markdown in content/.test(blockGuide("accordion") ?? ""), "the guide never describes chat's `content` array");
  check(blockGuide("nope") === null, "an unknown block has no guide");
  const catalog = legacy.listed.find((t) => t.name === "garden_insert_block");
  check((catalog?.description ?? "").includes(blockTypeNames()) && !(catalog?.inputSchema.required ?? []).includes("noteId"), "garden_insert_block names every type and can be called for a guide without a note");

  if (failures > 0) {
    console.error(`\nmcp:protocol:check — ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`mcp:protocol:check — both protocol eras served and in agreement, only real capabilities advertised, discovery complete; listing ${total} characters in full, ${readOnlyChars} read-only, instructions ${SERVER_INSTRUCTIONS.length}`);
  process.exit(0);
}

main().catch((error) => {
  console.error("mcp:protocol:check crashed:", error);
  process.exit(1);
});
