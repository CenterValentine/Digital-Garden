/**
 * The chats an item has been in, end to end: a running build, its MCP route over
 * HTTP, real Postgres rows, and the chip and the Links view in a browser. The calls
 * carry the fields the ChatGPT desktop app sends; no chat app is involved.
 *
 * Needs the app already serving this checkout's build, and its database:
 *   APP_PORT=3061 pnpm chat-links:smoke       (SHOTS=<dir> keeps screenshots)
 */
import { randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { chromium, type Page } from "@playwright/test";
import { prisma } from "@/lib/database/client";
import { createMcpTokenRecord } from "@/lib/domain/mcp/tokens";
import { checker, EDITOR_CAPS, withPerson, type ToolReply } from "./lib/note-editor-harness";

const { check, finish } = checker();
const origin = `http://localhost:${process.env.APP_PORT ?? "3061"}`;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const SETTING = { key: "chatProvenance.show" };

async function main(): Promise<void> {
  if (!/localhost|127\.0\.0\.1/.test(new URL(process.env.DATABASE_URL ?? "").hostname)) throw new Error("local database only");
  const before = await prisma.platformSetting.findUnique({ where: SETTING });
  await prisma.platformSetting.upsert({ where: SETTING, update: { value: true }, create: { ...SETTING, value: true } });
  const browser = await chromium.launch();
  try {
    await withPerson("chats", async ({ userId, folderId }) => {
      const connect = async (name: string) => {
        const { token } = await createMcpTokenRecord(userId, { name, capabilities: EDITOR_CAPS });
        const client = new Client({ name: "chat-links-smoke", version: "1" });
        await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}`, "User-Agent": name.startsWith("Claude") ? "Claude-User" : "codex-mcp-client/1" } } }));
        return async (tool: string, args: Record<string, unknown>, thread?: string) => {
          const reply = (await client.callTool({ name: tool, arguments: args, ...(thread ? { _meta: { threadId: thread } } : {}) })) as ToolReply;
          if (reply.isError) throw new Error(`${tool}: ${JSON.stringify(reply.content)}`);
          return reply;
        };
      };
      const gpt = await connect("ChatGPT (OAuth)");
      const claude = await connect("Claude");
      const rows = (contentId: string) => prisma.contentChatLink.findMany({ where: { userId, contentId }, orderBy: { firstAt: "asc" } });
      /** Stamps are written after the reply, so wait for the one expected. */
      const settled = async (contentId: string, sources: string) => {
        for (let i = 0; i < 40; i += 1) {
          if ((await rows(contentId)).map((r) => r.source).join() === sources) return true;
          await wait(100);
        }
        console.log("  rows:", (await rows(contentId)).map((r) => r.source).join());
        return false;
      };
      const [a, b] = [randomUUID(), randomUUID()];

      console.log("\nWhat is recorded");
      const started = String((await gpt("garden_open_editor", { title: "Started in chat", parentId: folderId }, a)).structuredContent?.id);
      check(await settled(started, "mcp-start"), "a note made in the chat editor is started, not written, by the chat");
      await gpt("garden_read", { id: started }, a);
      await gpt("garden_open_editor", { id: started }, a);
      await wait(600);
      const [one] = await rows(started);
      check(one.source === "mcp-start" && one.firstAt.getTime() === one.lastAt.getTime(), "showing it again in the same chat changes neither the claim nor its time");

      const mine = await prisma.contentNode.create({
        data: { ownerId: userId, parentId: folderId, title: "Written by hand", slug: `hand-${randomUUID()}`, contentType: "note", notePayload: { create: { tiptapJson: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Mine." }] }] }, searchText: "Mine." } } },
      });
      await claude("garden_read", { id: mine.id });
      check(await settled(mine.id, "mcp-open"), "a chat that only showed a note had it open");
      await wait(50);
      await gpt("garden_open_editor", { id: mine.id }, a);
      await settled(mine.id, "mcp-open,mcp-open");
      await wait(50);
      await gpt("garden_open", { id: mine.id }, b);
      check(await settled(mine.id, "mcp-open,mcp-open,mcp-open"), "three chats are three rows");
      check((await prisma.contentChatLink.count({ where: { userId: { not: userId }, contentId: mine.id } })) === 0, "nobody else has one");

      const session = randomUUID();
      await prisma.session.create({ data: { userId, token: session, expiresAt: new Date(Date.now() + 600_000) } });
      const open = async (id: string, colorScheme: "light" | "dark", width = 1500): Promise<Page> => {
        const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme, deviceScaleFactor: 2 });
        await context.addCookies([{ name: "session_token", value: session, domain: "localhost", path: "/" }]);
        const page = await context.newPage();
        await page.goto(`${origin}/content?content=${id}`, { waitUntil: "domcontentloaded" });
        await page.locator(".dg-chat-chip").waitFor({ timeout: 30_000 });
        return page;
      };
      const shot = async (page: Page, name: string) => {
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
      };

      console.log("\nThe one chip");
      const page = await open(mine.id, "light");
      const chip = page.locator(".dg-chat-chip");
      check((await chip.count()) === 1 && (await chip.getAttribute("data-role")) === "open", "one chip, in its quieter form");
      check(((await chip.getAttribute("aria-label")) ?? "").startsWith("Last used in ChatGPT, "), "it names the last chat that had the note open, by the app the person knows");
      await chip.locator(".dg-chat-seg-others").click();
      const cards = page.locator(".dg-chat-linkcard");
      check(await cards.nth(2).waitFor({ timeout: 10_000 }).then(() => true, () => false), '"+2" opens Links, which lists all three chats');
      const words = await cards.allInnerTexts();
      check(words[0].includes("ChatGPT chat") && words[2].includes("Claude chat") && words.every((w) => w.includes("Had this open")), "newest first, each under its own name");
      check((await cards.nth(0).locator("button.dg-chat-linkmain").count()) === 1 && (await cards.nth(2).locator("button.dg-chat-linkmain").count()) === 0, "a chat with an address opens; one without offers no button");
      check(await cards.evaluateAll((all) => all.every((card) => [...card.querySelectorAll(".dg-chat-linkwords > *")].every((line) => line.scrollWidth <= line.clientWidth && (line as HTMLElement).offsetHeight < 24))), "each line of a card fits at the sidebar's normal width");
      await wait(500);
      await shot(page, "links-light");
      await cards.nth(2).locator(".dg-chat-linkclear").click();
      check(await cards.nth(2).waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false) && (await rows(mine.id)).length === 2, "removing one removes that one");

      console.log("\nA writer takes over");
      await gpt("garden_write_note", { id: mine.id, mode: "append", content: "Added by the AI." }, a);
      check(await settled(mine.id, "mcp-write,mcp-open") || (await settled(mine.id, "mcp-open,mcp-write")), "the chat that wrote is now a writer");
      const dark = await open(mine.id, "dark");
      check((await dark.locator(".dg-chat-chip").getAttribute("data-role")) === "author" && ((await dark.locator(".dg-chat-chip").getAttribute("aria-label")) ?? "").startsWith("Back to ChatGPT chat, written"), "and leads the chip, over the newer one that only had it open");
      await dark.locator(".dg-chat-seg-others").click();
      await dark.locator(".dg-chat-linkcard").first().waitFor();
      await wait(500);
      await shot(dark, "links-dark");
      await dark.locator(".dg-chat-seg-more").click();
      check((await dark.locator('.dg-chat-menu [role="menuitem"]').allInnerTexts()).some((t) => t.includes("All chats")), "the chip's menu leads to them too");
      await shot(dark, "menu-dark");
      const narrow = await open(started, "light", 1100);
      check(((await narrow.locator(".dg-chat-chip").getAttribute("aria-label")) ?? "").startsWith("Back to ChatGPT chat, started"), "the note made in the chat editor leads back to where it was started");
      await shot(narrow, "started-narrow");
    });
  } finally {
    await browser.close();
    if (before) await prisma.platformSetting.update({ where: SETTING, data: { value: before.value ?? false } });
    else await prisma.platformSetting.deleteMany({ where: SETTING });
  }
  finish("chat links smoke");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
