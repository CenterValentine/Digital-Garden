/**
 * What the chat note editor's two smokes share: a throwaway person in a LOCAL
 * database, and the real MCP server answering in this process.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "mcp-handler";
import { prisma } from "@/lib/database/client";
import type { McpPrincipal } from "@/lib/domain/mcp/auth";
import { createGardenMcpServer, GARDEN_HANDLER_OPTIONS } from "@/lib/domain/mcp/server";

export interface ToolReply {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolReply>;

export const EDITOR_CAPS = ["garden:read", "garden:write-files", "garden:organize"];

export async function connectAs(userId: string, capabilities: string[] = EDITOR_CAPS, rootIds: string[] = []): Promise<CallTool> {
  const now = new Date().toISOString();
  const principal = {
    userId,
    origin: "https://garden.example",
    token: { id: "smoke", name: "Smoke", tokenPrefix: "smoke", capabilities, rootIds, allChats: true, readTokenCap: null, dailyCallCap: null, issuedVia: "pat", createdAt: now, lastUsedAt: null, expiresAt: null, revokedAt: null },
  } as unknown as McpPrincipal;
  const handler = createMcpHandler(createGardenMcpServer, GARDEN_HANDLER_OPTIONS);
  const inProcess: typeof fetch = (input, init) =>
    handler(Object.assign(new Request(input as string, init), { auth: { token: "smoke", clientId: "smoke", scopes: capabilities, extra: { principal } } }));
  const client = new Client({ name: "note-editor-smoke", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://smoke.invalid/api/mcp"), { fetch: inProcess }));
  return async (name, args) => (await client.callTool({ name, arguments: args })) as ToolReply;
}

export async function withPerson(label: string, run: (person: { userId: string; folderId: string }) => Promise<void>): Promise<void> {
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error(`refusing to create a throwaway user on ${host}`);
  const stamp = `${label}-${crypto.randomUUID().slice(0, 13)}`;
  const user = await prisma.user.create({ data: { username: `note_editor_${stamp}`, email: `note-editor-${stamp}@test.local`, role: "member" } });
  try {
    const folder = await prisma.contentNode.create({ data: { ownerId: user.id, title: "Essays", slug: `essays-${stamp}`, contentType: "folder" } });
    await run({ userId: user.id, folderId: folder.id });
  } finally {
    await prisma.collaborationDocument.deleteMany({ where: { ownerId: user.id } });
    await prisma.contentHistory.deleteMany({ where: { changedBy: user.id } });
    await prisma.contentNode.deleteMany({ where: { ownerId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}

export function checker() {
  let failures = 0;
  // A smoke that hangs should say so, not sit there.
  setTimeout(() => { console.error("✗ stopped after 100 s without finishing"); process.exit(1); }, 100_000).unref();
  return {
    check(pass: boolean, label: string): void {
      console.log(`  ${pass ? "✓" : "✗"} ${label}`);
      if (!pass) failures += 1;
    },
    finish(name: string): never {
      console.log(`\n${name}: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
      process.exit(failures === 0 ? 0 : 1);
    },
  };
}
