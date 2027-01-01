/**
 * The chat note editor's real View in headless Chromium, in a sandboxed iframe, with a
 * FAKE host in front and the REAL MCP server and database behind. What this proves is
 * the View and the garden; it proves nothing about any particular chat app.
 *
 * Needs Playwright's Chromium and local Postgres, so it is not in the `build` chain.
 *
 *   pnpm note-editor:browser-smoke        # optional: SHOTS=/some/dir for screenshots
 */
import { chromium, type Browser, type Frame, type Page } from "@playwright/test";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { NOTE_EDITOR_HTML } from "@/lib/domain/mcp/cards/note-editor.generated";
import { checker, connectAs, withPerson, type ToolReply } from "./lib/note-editor-harness";

const { check, finish } = checker();
const SHOTS = process.env.SHOTS;

/** Strict where the standard is: a wrong handshake gets an error, as in a real host. */
const HOST = `
  window.__log = [];
  window.__rule = "allow";
  window.__held = [];
  const frame = () => document.getElementById("view").contentWindow;
  const send = (m) => frame().postMessage({ jsonrpc: "2.0", ...m }, "*");
  window.__send = send;
  window.addEventListener("message", async (e) => {
    if (e.source !== frame()) return;
    const m = e.data;
    window.__log.push({ at: performance.now(), method: m.method, params: m.params, id: m.id, result: m.result });
    const sc = window.__scenario;
    if (m.method === "ui/initialize") {
      const p = m.params || {};
      if (!p.appInfo || !p.appInfo.version || !p.appCapabilities || typeof p.protocolVersion !== "string") return send({ id: m.id, error: { code: -32602, message: "Invalid params" } });
      send({ id: m.id, result: { protocolVersion: "2026-01-26", hostCapabilities: sc.capabilities, hostInfo: { name: "fake-host", version: "0" }, hostContext: sc.context } });
    } else if (m.method === "ui/notifications/initialized") send({ method: "ui/notifications/tool-result", params: sc.result });
    else if (m.method === "tools/call") {
      const rule = m.params.name === "garden_save_editor" ? window.__rule : "allow";
      if (rule === "deny") return send({ id: m.id, error: { code: -32000, message: "User denied the tool call" } });
      if (rule === "fail") return send({ id: m.id, error: { code: -32000, message: "upstream 502" } });
      if (rule === "hold") await new Promise((go) => window.__held.push(go));
      const result = await window.__garden(m.params.name, m.params.arguments);
      if (rule === "lose") return send({ id: m.id, error: { code: -32000, message: "connection reset" } });
      send({ id: m.id, result });
    } else if (m.method === "ui/request-display-mode") {
      send({ id: m.id, result: { mode: m.params.mode } });
      send({ method: "ui/notifications/host-context-changed", params: { displayMode: m.params.mode } });
    } else if (m.method === "ui/set-view-state") { window.__viewState = m.params.state; send({ id: m.id, result: {} }); }
    else if (m.id !== undefined && m.method) send({ id: m.id, result: {} });
  });
`;
const CAPS = { serverTools: {}, openLinks: {}, viewState: { maxBytes: 65536 }, updateModelContext: {} };
const CONTEXT = { theme: "light", displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] };

interface HostWindow { __log: Array<{ at: number; method?: string; params?: Record<string, any>; id?: number; result?: unknown }>; __rule: string; __held: Array<() => void>; __viewState: unknown; __send(m: unknown): void; __scenario: unknown } // eslint-disable-line @typescript-eslint/no-explicit-any -- loose JSON from the page
const inHost = <T,>(page: Page, fn: (w: HostWindow) => T) => page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
const rule = (page: Page, value: string) => page.evaluate((v) => { (window as unknown as HostWindow).__rule = v; }, value);

async function newHost(browser: Browser, call: Awaited<ReturnType<typeof connectAs>>, size = { width: 760, height: 640 }): Promise<Page> {
  const page = await browser.newPage({ viewport: size });
  await page.setContent("<!doctype html><body style='margin:0'></body>");
  await page.exposeFunction("__garden", call);
  await page.addScriptTag({ content: HOST });
  return page;
}

async function mount(page: Page, result: ToolReply, over: { capabilities?: object; context?: object } = {}): Promise<Frame> {
  await page.evaluate(({ html, sc }) => {
    const w = window as unknown as HostWindow;
    w.__log = [];
    w.__rule = "allow";
    w.__scenario = sc;
    const f = document.createElement("iframe");
    f.id = "view";
    f.setAttribute("sandbox", "allow-scripts allow-forms");
    f.style.cssText = "width:100%;height:100vh;border:0;display:block";
    // The empty CSP the resource declares, as a host would enforce it.
    f.srcdoc = html.replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'">');
    document.body.replaceChildren(f);
  }, { html: NOTE_EDITOR_HTML, sc: { capabilities: over.capabilities ?? CAPS, context: { ...CONTEXT, ...over.context }, result } });
  const frame = await (await page.waitForSelector("#view")).contentFrame();
  if (!frame) throw new Error("no frame");
  await frame.waitForSelector("#app:not([hidden]), #message button", { timeout: 8000 });
  return frame;
}

const status = (frame: Frame, want: string, timeout = 8000) =>
  frame.waitForFunction((t) => (document.getElementById("status")?.textContent ?? "").includes(t), want, { timeout }).then(() => true, () => false);
const textOf = async (id: string) => (await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).searchText.replace(/\s+/g, " ").trim();
const jsonOf = async (id: string) => JSON.stringify((await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).tiptapJson);
const saves = (page: Page) => inHost(page, (w) => w.__log.filter((m) => m.method === "tools/call" && m.params?.name === "garden_save_editor").length);

type Run = (ctx: { browser: Browser; call: Awaited<ReturnType<typeof connectAs>>; folderId: string; userId: string }) => Promise<void>;

const writing: Run = async ({ browser, call, folderId }) => {
  const page = await newHost(browser, call);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const opened = await call("garden_open_editor", { title: "Learning Philosophy", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  const t0 = Date.now();
  let frame = await mount(page, opened);
  const ready = Date.now() - t0;
  check((await frame.inputValue("#title")) === "Learning Philosophy" && (await status(frame, "Saved")), `[writing] the editor opens on the note (${ready} ms, local)`);
  const box = frame.locator(".editor");
  await box.click();
  await page.keyboard.type("# Why I write", { delay: 5 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Plain **bold** and *slanted* words.", { delay: 5 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("- first", { delay: 5 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("second", { delay: 5 });
  check(await status(frame, "Editing", 1000), "[writing] says Editing while words are unsaved");
  check(await status(frame, "Saved"), "[writing] then Saved, with nobody asked and no message sent");
  const stored = await jsonOf(id);
  check(stored.includes('"heading"') && stored.includes('"bold"') && stored.includes('"italic"') && stored.includes('"bulletList"') && (await textOf(id)).includes("second"), "[writing] the garden has the heading, formatting and list");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-light.png` });

  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  for (const [button, type] of [["Checklist", "taskList"], ["Numbered list", "orderedList"], ["Underline", "underline"], ["Strikethrough", "strike"], ["Inline code", "code"]]) {
    await frame.locator(`[aria-label="${button}"]`).click();
    await page.keyboard.type(`${type} `, { delay: 5 });
    if (!type.endsWith("List")) await frame.locator(`[aria-label="${button}"]`).click();
    else for (const _ of [1, 2]) await page.keyboard.press("Enter");
  }
  await frame.selectOption("#style", "quote");
  await page.keyboard.type("quoted", { delay: 5 });
  await page.keyboard.press("Enter");
  await frame.selectOption("#style", "code");
  await page.keyboard.type("let x = 1", { delay: 5 });
  await page.keyboard.press("ControlOrMeta+s");
  check(await status(frame, "Saved"), "[writing] Cmd/Ctrl+S saves at once");
  const more = await jsonOf(id);
  const absent = ['"taskList"', '"orderedList"', '"underline"', '"strike"', '"code"', '"blockquote"', '"codeBlock"'].filter((t) => !more.includes(t));
  check(absent.length === 0, `[writing] every toolbar format reaches the garden ${absent.join(" ")}`);

  await frame.fill("#title", "Why I Write");
  check((await status(frame, "Editing", 1000)) && (await status(frame, "Saved")) && (await prisma.contentNode.findUniqueOrThrow({ where: { id } })).title === "Why I Write", "[writing] a new title is saved");
  await frame.fill("#title", "");
  await box.click();
  check((await frame.inputValue("#title")) === "Why I Write", "[writing] an emptied title goes back to the last one");

  await frame.locator(".editor pre").click();
  await page.keyboard.press("ControlOrMeta+k");
  check((await frame.locator('button[aria-label="Link"]').isDisabled()) && !(await frame.locator("#linkbar").isVisible()), "[writing] a code block doesn't offer a link it can't hold");
  await frame.locator(".editor h1").click();
  await page.keyboard.press("ControlOrMeta+k");
  await frame.fill("#href", "javascript:alert(1)");
  await frame.locator('#linkbar button[type="submit"]').click();
  check(await frame.locator("#linkbar").isVisible(), "[writing] a script address is refused as a link");
  await frame.fill("#href", "example.com");
  await frame.locator('#linkbar button[type="submit"]').click();
  await status(frame, "Editing", 1000);
  check((await status(frame, "Saved")) && (await jsonOf(id)).includes('"href":"https://example.com"'), "[writing] a link is added and saved");

  const log = await inHost(page, (w) => w.__log.map((m) => m.method ?? ""));
  check(!log.includes("ui/update-model-context") && !log.includes("ui/message"), "[writing] nothing was ever sent towards the model");
  frame = await mount(page, opened);
  check((await frame.inputValue("#title")) === "Why I Write" && ((await frame.locator(".editor").textContent()) ?? "").includes("quoted"), "[writing] drawn again from the first, old result, it shows the note as it is now");
  await page.waitForTimeout(1600);
  check((await saves(page)) === 0, "[writing] opening a note saves nothing");
  check(errors.length === 0, `[writing] no errors in the console ${errors.slice(0, 2).join(" | ")}`);
  await page.close();
};

const trouble: Run = async ({ browser, call, folderId }) => {
  const page = await newHost(browser, call);
  const opened = await call("garden_open_editor", { title: "Trouble", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  const frame = await mount(page, opened);
  await frame.locator(".editor").click();
  await rule(page, "fail");
  await page.keyboard.type("survives an outage");
  check((await status(frame, "Unsaved changes")) && (await textOf(id)) === "", "[trouble] a failed save says so");
  await rule(page, "allow");
  check((await status(frame, "Saved")) && (await textOf(id)) === "survives an outage", "[trouble] and is tried again by itself");

  await rule(page, "lose");
  await page.keyboard.type(", and a lost reply");
  await status(frame, "Unsaved changes");
  await rule(page, "allow");
  check((await status(frame, "Saved")) && (await textOf(id)) === "survives an outage, and a lost reply", "[trouble] a save that landed but whose answer was lost is not applied twice");

  await rule(page, "hold");
  await page.keyboard.type(" one");
  await status(frame, "Saving");
  await page.keyboard.type(" two");
  check(await status(frame, "allow it", 6000), "[trouble] a save that is taking long mentions the app's own prompt");
  check((await inHost(page, (w) => w.__held.length)) === 1, "[trouble] only one save is ever in the air");
  await rule(page, "allow");
  await inHost(page, (w) => { w.__held.splice(0).forEach((go) => go()); });
  await page.waitForTimeout(100);
  check((await status(frame, "Saved")) && (await textOf(id)).endsWith("one two"), "[trouble] what was typed meanwhile follows");

  await rule(page, "deny");
  await page.keyboard.type(" declined");
  check(await status(frame, "Not saved"), "[trouble] a refusal by the app pauses saving");
  const asked = await saves(page);
  await page.keyboard.type(" more");
  await page.waitForTimeout(2600);
  check((await saves(page)) === asked, "[trouble] and nobody is asked again until they press Save");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-paused.png` });
  await rule(page, "allow");
  await frame.locator("#choices button").click();
  check((await status(frame, "Saved")) && (await textOf(id)).endsWith("declined more"), "[trouble] pressing Save saves all of it");

  await frame.evaluate(() => { Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); window.dispatchEvent(new Event("offline")); });
  await page.keyboard.type(" offline");
  check(await status(frame, "Offline"), "[trouble] offline is said plainly");
  await frame.evaluate(() => { Object.defineProperty(navigator, "onLine", { value: true, configurable: true }); window.dispatchEvent(new Event("online")); });
  check((await status(frame, "Saved")) && (await textOf(id)).endsWith("offline"), "[trouble] and it saves on return");

  await page.keyboard.type(" last words");
  await inHost(page, (w) => w.__send({ id: 900, method: "ui/resource-teardown", params: {} }));
  await page.waitForFunction(() => (window as unknown as HostWindow).__log.some((m) => m.id === 900 && m.result), null, { timeout: 5000 });
  check((await textOf(id)).endsWith("last words"), "[trouble] when the app closes the editor, the last words are saved before it answers");

  const reborn = await mount(page, opened);
  await reborn.locator(".editor").click();
  await page.keyboard.press("ControlOrMeta+End");
  await rule(page, "fail");
  await page.keyboard.type(" DRAFT");
  await page.waitForTimeout(700);
  const draft = await inHost(page, (w) => w.__viewState);
  const restored = await mount(page, opened, { context: { viewState: draft as object } });
  check((await status(restored, "Saved")) && (await textOf(id)).endsWith("DRAFT") && (await textOf(id)).split("last words").length === 2, "[trouble] words the app kept from a View that died come back once, and are saved");
  await page.close();
};

const together: Run = async ({ browser, call, folderId, userId }) => {
  const page = await newHost(browser, call);
  const opened = await call("garden_open_editor", { title: "Together", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const write = (...content: object[]) => prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content } as unknown as Prisma.InputJsonValue, searchText: extractSearchTextFromTipTap({ type: "doc", content }) } });
  await write(para("alpha"), para("beta"), { type: "callout", content: [para("boxed")] }, { type: "paragraph", content: [{ type: "text", text: "secret words", marks: [{ type: "privateText" }] }] });
  const frame = await mount(page, opened);
  check(((await frame.locator(".sealed-block").textContent()) ?? "").includes("Callout") && ((await frame.locator(".editor").textContent()) ?? "").includes("Private text"), "[together] blocks it can't edit are shown by name");
  check(!(await inHost(page, (w) => JSON.stringify(w.__log))).includes("secret") && !((await frame.locator(".editor").textContent()) ?? "").includes("secret"), "[together] private words never arrive");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-sealed.png` });
  await frame.locator(".editor p", { hasText: "alpha" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" mine");
  await write(para("alpha"), para("beta theirs"), { type: "callout", content: [para("boxed")] }, para("their new end"));
  check((await status(frame, "Saved")) && /alpha mine beta theirs .*boxed.* their new end/.test(await textOf(id)), "[together] changes in different places are combined");
  await page.keyboard.type("!");
  check((await status(frame, "Saved")) && (await textOf(id)).startsWith("alpha mine!"), "[together] and the cursor stayed where it was");

  await page.keyboard.type(" mine");
  await write(para("alpha THEIRS"), para("beta theirs"));
  check(await status(frame, "Changed elsewhere"), "[together] a change to the same paragraph stops and asks");
  check((await textOf(id)) === "alpha THEIRS beta theirs", "[together] and overwrites nothing meanwhile");
  await page.keyboard.type(" typed while asking");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-conflict.png` });
  await frame.locator("#choices button", { hasText: "Keep both" }).click();
  check((await status(frame, "Saved")) && (await textOf(id)).includes("alpha mine! mine typed while asking") && (await textOf(id)).includes("alpha THEIRS"), "[together] Keep both keeps both, with what was typed since");

  await prisma.contentNode.update({ where: { id }, data: { title: "Renamed elsewhere" } });
  await frame.fill("#title", "Renamed here");
  await frame.waitForSelector("#choices button:has-text('Keep my title')");
  await frame.locator("#choices button", { hasText: "Keep my title" }).click();
  await status(frame, "Saved");
  await page.waitForTimeout(300);
  check((await prisma.contentNode.findUniqueOrThrow({ where: { id } })).title === "Renamed here", "[together] a title changed elsewhere is a question too");

  await prisma.contentNode.update({ where: { id, ownerId: userId }, data: { deletedAt: new Date() } });
  await frame.locator(".editor").click();
  await page.keyboard.type("x");
  check((await status(frame, "Not saved")) && ((await frame.locator("#why").textContent()) ?? "").includes("deleted"), "[together] a deleted note is never called saved");
  await page.close();
};

const shapes: Run = async ({ browser, call, folderId }) => {
  const page = await newHost(browser, call, { width: 320, height: 560 });
  const opened = await call("garden_open_editor", { title: "Shapes", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  let frame = await mount(page, opened, { context: { theme: "dark" } });
  await frame.locator(".editor").click();
  await page.keyboard.type("Narrow and dark. " + "word ".repeat(60));
  await status(frame, "Saved");
  check(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "[shapes] nothing spills sideways at 320 px");
  check(await frame.evaluate(() => { const c = getComputedStyle(document.getElementById("app") as HTMLElement).backgroundColor.match(/\d+/g)?.map(Number) ?? [255]; return c[0] < 80; }), "[shapes] dark mode is dark");
  check(((await frame.locator("#words").textContent()) ?? "").startsWith("63 words"), "[shapes] words are counted");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-narrow-dark.png` });
  await page.setViewportSize({ width: 1000, height: 720 });
  await frame.locator("#expand").click();
  await frame.waitForSelector("body.large");
  check((await frame.locator("#expand").textContent()) === "Shrink" && (await frame.evaluate(() => (document.getElementById("app") as HTMLElement).getBoundingClientRect().height >= window.innerHeight - 1)), "[shapes] expanded, it fills the space and can shrink back");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-large-dark.png` });
  await frame.locator('[aria-label="Undo"]').focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  check((await frame.evaluate(() => document.activeElement?.id)) === "style" || (await frame.evaluate(() => document.activeElement?.className)) !== "", "[shapes] arrow keys move along the toolbar");
  check((await frame.locator('#tools [tabindex="0"]').count()) === 1, "[shapes] the toolbar is one Tab stop");
  check((await frame.locator('.editor[role="textbox"][aria-multiline="true"][aria-label]').count()) === 1, "[shapes] the text area says what it is to a screen reader");
  await frame.locator("#open").click();
  await page.waitForTimeout(100);
  check((await inHost(page, (w) => String(w.__log.find((m) => m.method === "ui/open-link")?.params?.url))).endsWith(`/open/${id}`), "[shapes] Open in Thinketh uses the note's own link");

  frame = await mount(page, opened, { capabilities: {}, context: { availableDisplayModes: ["inline"] } });
  check(((await frame.locator("#message").textContent()) ?? "").includes("can't edit notes in the chat yet") && (await frame.locator("#message button", { hasText: "Open in Thinketh" }).isVisible()), "[shapes] an app that can't call tools gets a link instead of a dead editor");
  const refused = await call("garden_open_editor", { title: "Nowhere" });
  await page.evaluate((sc) => { (window as unknown as HostWindow).__scenario = sc; }, { capabilities: CAPS, context: CONTEXT, result: refused });

  // A long note: paged in, and still quick to type in.
  const long = Array.from({ length: 1500 }, (_, i) => ({ type: "paragraph", content: [{ type: "text", text: `Paragraph ${i}. Learning is slow, and most of it happens after the lesson ends, when nobody is watching.` }] }));
  await prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content: long } as unknown as Prisma.InputJsonValue } });
  const t0 = Date.now();
  frame = await mount(page, opened);
  const opening = Date.now() - t0;
  const pages = await inHost(page, (w) => w.__log.filter((m) => m.params?.name === "garden_load_editor").length);
  check(pages > 1 && (await frame.locator(".editor > p").count()) === 1500, `[shapes] a 1,500-paragraph note arrives in ${pages} pages, whole (${opening} ms, local)`);
  await frame.locator(".editor p").first().click();
  const typing = Date.now();
  await page.keyboard.type("quick typing here ");
  const perKey = (Date.now() - typing) / 18;
  check((await status(frame, "Saved")) && perKey < 50, `[shapes] typing in it takes ${perKey.toFixed(1)} ms a key`);
  const sent = await inHost(page, (w) => JSON.stringify(w.__log.filter((m) => m.params?.name === "garden_save_editor").pop()?.params).length);
  check(sent < 1500, `[shapes] and a save sends the paragraph, not the note (${sent} characters)`);
  await page.close();
};

async function main() {
  await withPerson("browser", async ({ userId, folderId }) => {
    const call = await connectAs(userId);
    const browser = await chromium.launch();
    try {
      const outcomes = await Promise.allSettled([writing, trouble, together, shapes].map((run) => run({ browser, call, folderId, userId })));
      for (const outcome of outcomes) if (outcome.status === "rejected") check(false, `a scenario stopped: ${String(outcome.reason).slice(0, 400)}`);
    } finally {
      await browser.close();
    }
  });
  await prisma.$disconnect();
  finish("note editor browser smoke");
}

main().catch((error) => { console.error(error); process.exit(1); });
