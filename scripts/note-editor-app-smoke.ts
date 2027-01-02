/**
 * The chat note editor against the REAL app: a production build of this checkout, its
 * MCP route over HTTP with a bearer token, and Thinketh's own web editor open on the
 * same note. Only the chat app is fake.
 *
 * Needs `next build` done here with NEXT_PUBLIC_HOCUSPOCUS_URL on a free localhost
 * port (the collaboration server is started on it), Playwright's Chromium and local
 * Postgres, so it is not in the `build` chain.
 *
 *   APP_PORT=3061 pnpm note-editor:app-smoke
 */
import { spawn, type ChildProcess } from "node:child_process";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { chromium } from "@playwright/test";
import { prisma } from "@/lib/database/client";
import { NOTE_EDITOR_HTML } from "@/lib/domain/mcp/cards/note-editor.generated";
import { NOTE_EDITOR_URI } from "@/lib/domain/mcp/cards/note-editor";
import { createMcpTokenRecord } from "@/lib/domain/mcp/tokens";
import { checker, EDITOR_CAPS, withPerson, type CallTool, type ToolReply } from "./lib/note-editor-harness";
import { inHost, mount, newHost, status, type HostWindow } from "./lib/note-editor-host";

const { check, finish } = checker();
const appPort = process.env.APP_PORT ?? "3061";
const origin = `http://localhost:${appPort}`;
const collab = new URL(process.env.NEXT_PUBLIC_HOCUSPOCUS_URL ?? "");
if (collab.hostname !== "localhost") throw new Error("NEXT_PUBLIC_HOCUSPOCUS_URL must be on localhost");
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const answers = (url: string) => fetch(url).then(() => true, () => false);
const median = (ms: number[]) => Math.round([...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]);

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: "note-editor-app-smoke", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}

async function main(): Promise<void> {
  if ((await answers(origin)) || (await answers(`http://localhost:${collab.port}/healthz`))) throw new Error("one of the two ports is already in use");
  const running: ChildProcess[] = [
    spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", appPort], { stdio: "ignore" }),
    spawn(process.execPath, ["--import", "tsx", "server/hocuspocus/bootstrap.ts"], { env: { ...process.env, PORT: collab.port, HOCUSPOCUS_PORT: collab.port }, stdio: "ignore" }),
  ];
  const browser = await chromium.launch();
  try {
    for (let i = 0; i < 150 && !((await answers(`${origin}/api/health`)) && (await answers(`http://localhost:${collab.port}/healthz`))); i += 1) await wait(200);

    await withPerson("app", async ({ userId, folderId }) => {
      const textOf = async (id: string) => (await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).searchText;

      console.log("\nOver HTTP");
      const { token } = await createMcpTokenRecord(userId, { name: "App smoke", capabilities: EDITOR_CAPS });
      const client = await connect(token);
      const names = (await client.listTools()).tools.map((t) => t.name);
      check(["garden_open_editor", "garden_load_editor", "garden_save_editor"].every((n) => names.includes(n)), "a connection that may write lists the editor's tools");
      const reader = await connect((await createMcpTokenRecord(userId, { name: "Reader", capabilities: ["garden:read"] })).token);
      check(!(await reader.listTools()).tools.some((t) => t.name.endsWith("_editor")), "a read-only one doesn't");
      check((await fetch(`${origin}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer dgmcp_nope" }, body: "{}" })).status === 401, "a bad token is refused before any tool runs");
      const t0 = performance.now();
      const resource = (await client.readResource({ uri: NOTE_EDITOR_URI })).contents[0] as { text?: string; mimeType?: string };
      check(resource.text === NOTE_EDITOR_HTML && resource.mimeType === "text/html;profile=mcp-app", `the built app serves the editor (${Math.round(performance.now() - t0)} ms, first request)`);

      const saves: number[] = [];
      const call: CallTool = async (name, args) => {
        const start = performance.now();
        const reply = (await client.callTool({ name, arguments: args })) as ToolReply;
        if (name === "garden_save_editor") saves.push(performance.now() - start);
        return reply;
      };
      const opened = await call("garden_open_editor", { title: "Learning Philosophy", parentId: folderId });
      const id = String(opened.structuredContent?.id);

      console.log("\nWriting in the chat");
      const chat = await newHost(browser, call);
      const view = await mount(chat, opened);
      const text = view.locator(".editor");
      await text.click();
      await chat.keyboard.type("Written in the chat.");
      check((await status(view, "Editing")) && (await status(view, "Saved")) && (await textOf(id)).includes("Written in the chat."), "what is typed in the chat is in the garden");
      for (let i = 0; i < 8; i += 1) {
        await chat.keyboard.type(` ${i}`);
        await chat.keyboard.press("ControlOrMeta+s");
        await status(view, "Saved");
      }
      console.log(`  · one autosave over HTTP, median of ${saves.length}: ${median(saves)} ms (local, production build, database copy)`);

      await view.locator("#open").click();
      await chat.waitForFunction(() => (window as unknown as HostWindow).__log.some((m) => m.method === "ui/open-link"), null, { timeout: 5000 }).catch(() => undefined);
      const asked = await inHost(chat, (w) => w.__log.filter((m) => m.method === "ui/open-link").map((m) => String(m.params?.url)));
      check(asked.length === 1 && asked[0] === `${origin}/open/${id}`, `"Open in Thinketh" asks the chat app to open this note's web address`);

      console.log("\nThe same note in Thinketh");
      const session = crypto.randomUUID();
      await prisma.session.create({ data: { userId, token: session, expiresAt: new Date(Date.now() + 600_000) } });
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addCookies([{ name: "session_token", value: session, domain: "localhost", path: "/" }]);
      const web = await context.newPage();
      await web.goto(`${origin}/content?content=${id}`, { waitUntil: "domcontentloaded" });
      const webText = web.locator(".ProseMirror").filter({ hasText: "Written in the chat." }).first();
      check(await webText.waitFor({ timeout: 30_000 }).then(() => true, () => false), "Thinketh opens it with the same words");
      await webText.click();
      await web.keyboard.press("ControlOrMeta+End");
      await web.keyboard.press("End");
      await web.keyboard.press("Enter");
      await web.keyboard.type("Written in Thinketh.");
      for (let i = 0; i < 60 && !(await textOf(id)).includes("Written in Thinketh."); i += 1) await wait(250);
      const webSaved = (await textOf(id)).includes("Written in Thinketh.");
      check(webSaved, "Thinketh's editor still saves as it did");
      if (!webSaved) {
        // Seen once in about 30 runs, cause unknown (MCP-NOTE-EDITOR.md, known defects).
        const shown = await web.evaluate(() => [...document.querySelectorAll(".ProseMirror")].map((e) => (e as HTMLElement).innerText));
        throw new Error(`nothing after this can be judged. Thinketh shows ${JSON.stringify(shown)}; stored ${JSON.stringify(await textOf(id))}`);
      }
      check((await prisma.collaborationDocument.count({ where: { contentId: id } })) === 1, "the note now has a live copy, which the chat must write through");
      if (process.env.SHOTS) await web.screenshot({ path: `${process.env.SHOTS}/app-web.png` });

      const arrived = async (words: string) => {
        const start = performance.now();
        const shown = await text.filter({ hasText: words }).waitFor({ timeout: 15_000 }).then(() => true, () => false);
        return { shown, took: ((performance.now() - start) / 1000).toFixed(1) };
      };
      const first = await arrived("Written in Thinketh.");
      check(first.shown, "the chat editor shows it without being touched");
      await web.keyboard.press("Enter");
      await web.keyboard.type("And a second line.");
      const second = await arrived("And a second line.");
      check(second.shown, `and the next line too, ${second.took} s after the last key`);

      saves.length = 0;
      await text.locator("p").first().click();
      await chat.keyboard.press("End");
      await chat.keyboard.type(" Then back in the chat.");
      check((await status(view, "Editing")) && (await status(view, "Saved", 20_000)), "typing in the chat again still saves");
      const all = ["Written in the chat.", "Then back in the chat.", "Written in Thinketh."];
      const has = async (read: () => Promise<string | null>) => {
        for (let i = 0; i < 40; i += 1) {
          const now = (await read()) ?? "";
          if (all.every((part) => now.split(part).length === 2)) return true;
          await wait(250);
        }
        return false;
      };
      check(await has(() => textOf(id)), "the garden has both people's words, once each");
      check(await has(() => text.textContent()), "so does the chat editor");
      check(await has(() => web.locator(".ProseMirror").filter({ hasText: "Written in Thinketh." }).first().textContent()), "and the open Thinketh editor shows them without a reload");
      for (let i = 0; i < 8; i += 1) {
        await chat.keyboard.type(` ${i}`);
        await chat.keyboard.press("ControlOrMeta+s");
        await status(view, "Saved", 20_000);
      }
      console.log(`  · one autosave over HTTP, median of ${saves.length}: ${median(saves)} ms (local, production build, live copy)`);

      console.log("\nA table, and a folded heading");
      await text.locator("p").last().click();
      await chat.keyboard.press("End");
      await chat.keyboard.press("Enter");
      await chat.keyboard.type("## Kept together");
      await chat.keyboard.press("Enter");
      await view.locator('[aria-label="Table"]').first().click();
      await chat.keyboard.type("Cell from the chat");
      await status(view, "Editing");
      check(await status(view, "Saved", 20_000), "a table written in the chat is saved through the live copy");
      const webTable = web.locator(".ProseMirror table", { hasText: "Cell from the chat" });
      check(await webTable.waitFor({ timeout: 10_000 }).then(() => true, () => false), "the open Thinketh editor draws it as a table");

      await view.locator(".editor > p").last().click();
      await view.locator('.tools [aria-label="Columns"]').click();
      await chat.keyboard.type("Left from the chat");
      await chat.keyboard.press("Tab");
      await chat.keyboard.type("Right from the chat");
      await view.locator(".editor > p").last().click();
      await view.locator('.tools [aria-label="Tabs"]').click();
      await chat.keyboard.type("Tab one from the chat");
      await status(view, "Editing");
      check(await status(view, "Saved", 20_000), "columns and tabs written in the chat are saved through the live copy");
      const webTabs = web.locator(".ProseMirror .block-tabs", { hasText: "Tab one from the chat" });
      check(await webTabs.waitFor({ timeout: 10_000 }).then(() => true, () => false), "the open Thinketh editor draws the tabs");
      const beside = await web.locator(".ProseMirror .block-column").evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((b) => [Math.round(b.left), Math.round(b.top)]));
      check(beside.length === 2 && beside[0][1] === beside[1][1] && beside[0][0] < beside[1][0], `and the columns, side by side (${JSON.stringify(beside)})`);
      // "Confirm your email" lies over the end of the note until it is closed.
      await web.locator('[role="status"] [aria-label="Dismiss"]').click({ timeout: 2000 }).catch(() => undefined);
      await webTabs.locator(".block-tab-btn").nth(1).click();
      await webTabs.locator(".block-tab-panel-active p").first().click();
      await web.keyboard.type("Tab two from Thinketh");
      await chat.keyboard.type(", and more");
      await view.locator(".block-tab-panel", { hasText: "Tab two from Thinketh" }).waitFor({ state: "attached", timeout: 15_000 }).catch(() => undefined);
      await chat.keyboard.type(", and still");
      await status(view, "Editing");
      await status(view, "Saved", 20_000);
      check((await view.locator(".block-tab-panel:not(.tab-hidden)").textContent()) === "Tab one from the chat, and more, and still" && !(await view.locator("#banner").isVisible()), `someone working in another tab there takes neither the tab nor the cursor here (on show: ${await view.locator(".block-tab-panel:not(.tab-hidden)").textContent()}; ${await view.locator("#status").textContent()} ${await view.locator("#why").textContent()})`);
      const inBoth = async () => { const now = JSON.stringify(await textOf(id)); return now.includes("Tab two from Thinketh") && now.includes("and more, and still"); };
      let kept = false;
      for (let i = 0; i < 40 && !kept; i += 1) { kept = await inBoth(); await wait(250); }
      check(kept, "and the garden has both");
      if (process.env.SHOTS) await web.screenshot({ path: `${process.env.SHOTS}/app-layouts.png` });

      // Thinketh opens any section its cursor is in, so that is moved out of this one first.
      await web.locator(".ProseMirror p", { hasText: "Written in the chat." }).first().click();
      await view.locator(".editor h2 .dg-fold-gutter").click();
      await status(view, "Editing");
      await status(view, "Saved", 20_000);
      check(await webTable.waitFor({ state: "hidden", timeout: 10_000 }).then(() => true, () => false), "a heading folded in the chat is folded there too");
      check((await web.locator(".ProseMirror h2#kept-together").count()) === 1, "where headings still have their link addresses");

      console.log("\nAsking the AI to look");
      const read = (await client.callTool({ name: "garden_read", arguments: { id } })) as ToolReply;
      check(JSON.stringify(read.content).includes("Then back in the chat."), "garden_read gives the latest saved version");
      check((await prisma.contentNode.count({ where: { ownerId: userId, contentType: "note", title: "Learning Philosophy" } })) === 1, "and there is still one note");
      await web.close();
    });
  } finally {
    await browser.close();
    running.forEach((child) => child.kill());
  }
  finish("note editor app smoke");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
