/**
 * The chat note editor's real View in headless Chromium, in a sandboxed iframe, with a
 * FAKE host in front and the REAL MCP server and database behind. What this proves is
 * the View and the garden; it proves nothing about any particular chat app.
 *
 * Needs Playwright's Chromium and local Postgres, so it is not in the `build` chain.
 *
 *   pnpm note-editor:browser-smoke        # optional: SHOTS=/some/dir for screenshots, ONLY=blocks for one scenario
 */
import { chromium, type Browser, type Page, type Frame } from "@playwright/test";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { PALETTES } from "@/lib/design/palettes";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { checker, connectAs, withPerson, type CallTool } from "./lib/note-editor-harness";
import { CAPS, CONTEXT, inHost, mount, newHost, rule, status, type HostWindow } from "./lib/note-editor-host";

const { check, finish } = checker();
const SHOTS = process.env.SHOTS;

const textOf = async (id: string) => (await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).searchText.replace(/\s+/g, " ").trim();
const jsonOf = async (id: string) => JSON.stringify((await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).tiptapJson);
const saves = (page: Page) => inHost(page, (w) => w.__log.filter((m) => m.method === "tools/call" && m.params?.name === "garden_save_editor").length);

type Run = (ctx: { browser: Browser; call: CallTool; folderId: string; userId: string }) => Promise<void>;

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
  await frame.locator('[aria-label="Quote"]').click();
  await page.keyboard.type("quoted", { delay: 5 });
  check((await frame.getAttribute('[aria-label="Quote"]', "aria-pressed")) === "true", "[writing] the Quote button shows when the cursor is in one");
  await page.keyboard.press("Enter");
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

  await rule(page, "expired");
  await page.keyboard.type(" signed out");
  check((await status(frame, "Not saved")) && ((await frame.locator("#why").textContent()) ?? "").includes("no longer connected") && ((await frame.locator(".editor").textContent()) ?? "").includes("signed out"), "[trouble] an expired connection is named, and the words stay");
  await rule(page, "allow");
  await frame.locator("#choices button").first().click();
  check((await status(frame, "Saved")) && (await textOf(id)).includes("signed out"), "[trouble] after reconnecting, Save sends them");

  await frame.evaluate(() => { Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); window.dispatchEvent(new Event("offline")); });
  await page.keyboard.type(" offline");
  check(await status(frame, "Offline"), "[trouble] offline is said plainly");
  await frame.evaluate(() => { Object.defineProperty(navigator, "onLine", { value: true, configurable: true }); window.dispatchEvent(new Event("online")); });
  check((await status(frame, "Saved")) && (await textOf(id)).endsWith("offline"), "[trouble] and it saves on return");

  await page.keyboard.type(" last words");
  await inHost(page, (w) => w.__send({ id: 900, method: "ui/resource-teardown", params: {} }));
  await page.waitForFunction(() => (window as unknown as HostWindow).__log.some((m) => m.id === 900 && m.result), null, { timeout: 5000 });
  check((await textOf(id)).endsWith("last words"), "[trouble] when the app closes the editor, the last words are saved before it answers");

  for (const [loadRule, words] of [["fail", "didn't answer"], ["expired", "no longer connected"]]) {
    await page.evaluate((r) => { (window as unknown as HostWindow).__loadRule = r; }, loadRule);
    const shut = await mount(page, opened);
    const says = (await shut.locator("#message").textContent()) ?? "";
    check(says.includes(words) && says.includes("Everything that was saved is safe"), `[trouble] a note that can't open says why, and that saved text is safe (${loadRule})`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/cannot-open-${loadRule}.png` });
    await page.evaluate(() => { (window as unknown as HostWindow).__loadRule = "allow"; });
    await shut.locator("#message button", { hasText: "Try again" }).click();
    check(await status(shut, "Saved"), `[trouble] and Try again opens it (${loadRule})`);
  }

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
  await write(para("alpha"), para("beta"), { type: "cardPanel", content: [para("boxed")] }, { type: "paragraph", content: [{ type: "text", text: "secret words", marks: [{ type: "privateText" }] }] });
  const frame = await mount(page, opened);
  check(((await frame.locator(".sealed-block").textContent()) ?? "").includes("Card panel") && ((await frame.locator(".editor").textContent()) ?? "").includes("Private text"), "[together] blocks it can't edit are shown by name");
  check(!(await inHost(page, (w) => JSON.stringify(w.__log))).includes("secret") && !((await frame.locator(".editor").textContent()) ?? "").includes("secret"), "[together] private words never arrive");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-sealed.png` });
  await frame.locator(".sealed-open").click();
  await page.waitForTimeout(100);
  check((await inHost(page, (w) => String(w.__log.filter((m) => m.method === "ui/open-link").pop()?.params?.url))).endsWith(`/open/${id}`), "[together] and each has a way to edit it in Thinketh");
  await frame.locator(".editor p", { hasText: "alpha" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" mine");
  await write(para("alpha"), para("beta theirs"), { type: "cardPanel", content: [para("boxed")] }, para("their new end"));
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

  // Typed first: otherwise the editor may have taken up the other title by now, and there is no question.
  await frame.fill("#title", "Renamed here");
  await prisma.contentNode.update({ where: { id }, data: { title: "Renamed elsewhere" } });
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

/** The person works in Thinketh with the chat beside it, and never touches the editor here. */
const live: Run = async ({ browser, call, folderId }) => {
  const page = await newHost(browser, call);
  const opened = await call("garden_open_editor", { title: "Live", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const write = (...content: object[]) => prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content } as unknown as Prisma.InputJsonValue } });
  const shows = (frame: Frame, want: string, timeout = 5000) => frame.waitForFunction((t) => `${(document.getElementById("title") as HTMLInputElement).value}|${document.querySelector(".editor")?.textContent}`.includes(t), want, { timeout }).then(() => true, () => false);
  const loads = () => inHost(page, (w) => w.__log.filter((m) => m.method === "tools/call" && m.params?.name === "garden_load_editor").length);
  await write(para("first"), para("second"));
  const frame = await mount(page, opened);

  await write(para("first"), para("second, from Thinketh"));
  check(await shows(frame, "second, from Thinketh"), "[live] a change made in Thinketh appears in an editor nobody touches");
  await prisma.contentNode.update({ where: { id }, data: { title: "Live, renamed" } });
  check(await shows(frame, "Live, renamed"), "[live] so does a new title");
  check((await status(frame, "Saved")) && (await saves(page)) === 0, "[live] and showing them saves nothing");

  await frame.locator(".editor p").first().click();
  for (let i = 0; i < "first".length; i += 1) await page.keyboard.press("ArrowLeft");
  await write(para("first"), para("second, from Thinketh"), para("third"));
  await shows(frame, "third");
  await page.keyboard.type("my ");
  check((await status(frame, "Editing")) && (await status(frame, "Saved")) && (await textOf(id)) === "my first second, from Thinketh third", "[live] the cursor stays where it was when they arrive");

  await page.evaluate(() => { const gap = document.createElement("div"); gap.style.height = "3000px"; document.body.prepend(gap); });
  await page.waitForTimeout(600);
  const before = await loads();
  await write(para("my first"), para("changed while out of sight"));
  await page.waitForTimeout(7000);
  check((await loads()) === before, "[live] scrolled out of sight, it asks the garden nothing");
  await page.evaluate(() => document.getElementById("view")?.scrollIntoView());
  check(await shows(frame, "changed while out of sight", 2000), "[live] and it is up to date as soon as it is back in view");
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

/** Tables, callouts, note links and folded headings, as a person meets them. */
const blocks: Run = async ({ browser, call, folderId, userId }) => {
  const page = await newHost(browser, call);
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  type Json = { type?: string; attrs?: Record<string, unknown>; text?: string; content?: Json[] };
  const stored = async (id: string) => JSON.parse(await jsonOf(id)) as Json;
  const words = (n?: Json): string => n?.text ?? (n?.content ?? []).map(words).join("|");
  const settled = async (frame: Awaited<ReturnType<typeof mount>>) => { await status(frame, "Editing", 1500); return status(frame, "Saved"); };
  const fresh = async (title: string, content?: object[]) => {
    const opened = await call("garden_open_editor", { title, parentId: folderId });
    const id = String(opened.structuredContent?.id);
    if (content) await prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content } as unknown as Prisma.InputJsonValue } });
    return { id, opened, frame: await mount(page, opened) };
  };
  const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const head = (level: number, text: string, collapsed = false) => ({ type: "heading", attrs: { level, collapsed }, content: [{ type: "text", text }] });

  const clickBelow = async (frame: Awaited<ReturnType<typeof mount>>) => {
    const box = await frame.locator("#page").boundingBox();
    await frame.locator("#page").click({ position: { x: 300, y: (box?.height ?? 0) - 6 } });
  };

  // Callouts.
  const c = await fresh("Callout");
  await c.frame.locator(".editor").click();
  await page.keyboard.type("> [!tip] Start small", { delay: 3 });
  await settled(c.frame);
  let callout = (await stored(c.id)).content?.[0];
  check(callout?.type === "callout" && callout.attrs?.type === "tip" && words(callout) === "Start small", `[blocks] typing > [!tip] makes a callout (${JSON.stringify(callout).slice(0, 160)})`);
  await c.frame.locator('[aria-label="Callout title"]').click();
  await page.keyboard.type("Remember", { delay: 3 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Really. ", { delay: 3 });
  await c.frame.selectOption('[aria-label="Callout type"]', "warning");
  await settled(c.frame);
  callout = (await stored(c.id)).content?.[0];
  check(callout?.attrs?.type === "warning" && callout.attrs.title === "Remember" && words(callout) === "Really. Start small", `[blocks] its title and type change, and Enter goes from the title to the text (${words(callout)})`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/callout.png` });
  await c.frame.locator(".callout p").click();
  check((await c.frame.getAttribute('[aria-label="Callout"]', "aria-pressed")) === "true", "[blocks] the toolbar shows the cursor is in one");
  await c.frame.locator('.tools [aria-label="Callout"]').click();
  await settled(c.frame);
  check(words(await stored(c.id)).startsWith("Remember|Really. Start small") && (await stored(c.id)).content?.[0].type === "paragraph", "[blocks] taking the callout off keeps its title and its words");

  // Tables.
  const t = await fresh("Table");
  await t.frame.locator(".editor").click();
  check(!(await t.frame.locator("#blockbar").isVisible()), "[blocks] the table actions stay out of the way");
  await t.frame.locator('[aria-label="Table"]').first().click();
  for (const word of ["Name", "Born", "Known for", "Ada", "1815", "Notes", "Alan", "1912", "Machines"]) {
    await page.keyboard.type(word, { delay: 2 });
    if (word !== "Machines") await page.keyboard.press("Tab");
  }
  await t.frame.locator("#blockbar button", { hasText: "Add row" }).click();
  await t.frame.locator("#blockbar button", { hasText: "Add column" }).click();
  await settled(t.frame);
  let table = (await stored(t.id)).content?.find((n) => n.type === "table");
  check(table?.content?.length === 4 && table.content.every((r) => r.content?.length === 4) && words(table.content[0]) === "Name|Born|Known for|" && words(table.content[2]).startsWith("Alan|1912|Machines"), `[blocks] a table is added, filled with Tab, and given a row and a column (${words(table)})`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/table.png` });
  await t.frame.locator(".editor td", { hasText: "Ada" }).click();
  await t.frame.locator("#blockbar button", { hasText: "Delete row" }).click();
  await settled(t.frame);
  table = (await stored(t.id)).content?.find((n) => n.type === "table");
  check(table?.content?.length === 3 && !words(table).includes("Ada") && words(table).includes("Alan"), "[blocks] Delete row takes that row");
  await clickBelow(t.frame);
  await page.keyboard.type("after it");
  await settled(t.frame);
  check(words((await stored(t.id)).content?.at(-1)) === "after it", "[blocks] and there is a line to write on below it");

  // Note links, in a sentence and in a cell.
  const target = await prisma.contentNode.create({ data: { ownerId: userId, title: "On Practice", slug: `on-practice-${Date.now()}`, contentType: "note" } });
  const wiki = (targetId: string | null, targetTitle: string) => ({ type: "paragraph", content: [{ type: "text", text: "see " }, { type: "wikiLink", attrs: { targetId, targetTitle } }, { type: "text", text: " there" }] });
  const l = await fresh("Links", [wiki(target.id, "On Practice"), { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", attrs: { colwidth: [180] }, content: [wiki(null, "on practice")] }] }] }, wiki(null, "Nowhere")]);
  const opens = () => inHost(page, (w) => w.__log.filter((m) => m.method === "ui/open-link").map((m) => String(m.params?.url)));
  check((await l.frame.locator(".note-link").count()) === 2, "[blocks] links to real notes look like links; one to nowhere doesn't");
  await l.frame.locator(".note-link").first().click();
  await l.frame.locator("td .note-link").click();
  await page.waitForTimeout(150);
  check((await opens()).join() === [1, 2].map(() => `https://garden.example/open/${target.id}`).join(), `[blocks] clicking one opens that note (${(await opens()).join()})`);
  await page.waitForTimeout(1500);
  check((await saves(page)) === 0, "[blocks] and following links changes nothing");

  // New note links, made by typing [[.
  const inEssays = await prisma.contentNode.create({ data: { ownerId: userId, title: "On Practising", slug: `on-practising-${Date.now()}`, contentType: "note", parentId: folderId } });
  const m = await fresh("Menu");
  const offers = m.frame.locator('#notemenu [role="option"]');
  const offered = async (n: number) => { await m.frame.waitForFunction((k) => document.querySelectorAll('#notemenu [role="option"]').length === k, n, { timeout: 4000 }).catch(() => undefined); return (await offers.allTextContents()).join("|"); };
  await m.frame.locator(".editor").click();
  await page.keyboard.type("As I said in [[on pract", { delay: 15 });
  check((await offered(2)).includes("On PractisingEssays"), `[blocks] typing [[ offers the notes with those words, and where they are (${await offered(2)})`);
  const shownAt = await m.frame.evaluate(() => { const b = (document.getElementById("notemenu") as HTMLElement).getBoundingClientRect(); return b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth; });
  check(shownAt, "[blocks] the menu fits in the editor's own frame");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/note-menu.png` });
  while (!((await m.frame.locator('#notemenu [aria-selected="true"]').textContent()) ?? "").includes("Practising")) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" and elsewhere");
  await settled(m.frame);
  const line = (await stored(m.id)).content?.[0].content ?? [];
  check(line.length === 3 && line[0].text === "As I said in " && line[1].type === "wikiLink" && line[1].attrs?.targetId === inEssays.id && line[2].text === " and elsewhere", "[blocks] Enter puts the link in the sentence, and the garden has it");
  await m.frame.locator(".note-link").click();
  await page.waitForTimeout(100);
  check((await opens()).at(-1) === `https://garden.example/open/${inEssays.id}`, "[blocks] it opens its note at once");
  await clickBelow(m.frame);
  await page.keyboard.press("Enter");
  await page.keyboard.type("([[On Practice", { delay: 15 });
  await offered(1);
  await page.keyboard.type("]])", { delay: 15 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("[[on pract", { delay: 15 });
  await offered(2);
  await page.keyboard.press("Escape");
  await page.keyboard.type("ice", { delay: 15 });
  check((await m.frame.locator("#notemenu").count()) === 0, "[blocks] Escape closes the menu, and it stays closed while typing on");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [[on pract", { delay: 15 });
  await offered(2);
  await offers.last().click();
  await settled(m.frame);
  const made = (await stored(m.id)).content ?? [];
  const kinds = (n: Json | undefined): string => (n?.content ? `${n.type}(${n.content.map(kinds).join()})` : (n?.type ?? ""));
  check(made.some((n) => kinds(n) === "paragraph(text,wikiLink,text)" && n.content?.[0].text === "(" && n.content[1].attrs?.targetId === target.id), "[blocks] [[a full title]] is a link too");
  check(made.some((n) => n.content?.[0].text === "[[on practice"), "[blocks] words left alone stay words");
  check(made.some((n) => kinds(n) === "bulletList(listItem(paragraph(wikiLink)))"), `[blocks] a click works as well, in a list (${made.map(kinds).join(" ")})`);
  await page.keyboard.press("ControlOrMeta+z");
  check((await m.frame.locator(".editor li").textContent())?.includes("[[on pract") === true, "[blocks] undo gives the typed words back");

  // Web addresses.
  const w = await fresh("Addresses");
  await w.frame.locator(".editor").click();
  for (const words of ["google.com ", "https://a.example/x?y=1 ", "me@example.com ", "README.md "]) {
    await page.keyboard.type(words, { delay: 4 });
    await page.keyboard.press("Enter");
  }
  const over = async (address: string) => {
    await page.keyboard.type("my words", { delay: 4 });
    for (let i = 0; i < 8; i += 1) await page.keyboard.press("Shift+ArrowLeft");
    await page.waitForTimeout(40);
    await w.frame.locator(".editor").evaluate((e, text) => { const d = new DataTransfer(); d.setData("text/plain", text); e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, address);
    await page.waitForTimeout(40);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
  };
  for (const address of ["https://example.com/a", "example.com", "ftp://files.example/a", "other words"]) await over(address);
  await settled(w.frame);
  const addressed = ((await stored(w.id)).content ?? []).slice(0, 8).map((n) => `${n.content?.[0].text}>${(n.content?.[0] as { marks?: Json[] } | undefined)?.marks?.[0]?.attrs?.href ?? ""}`);
  check(addressed.slice(0, 4).join() === "google.com>https://google.com,https://a.example/x?y=1>https://a.example/x?y=1,me@example.com>mailto:me@example.com,README.md >", `[blocks] addresses become links as they are typed (${addressed.slice(0, 4).join()})`);
  check(addressed.slice(4).join() === "my words>https://example.com/a,my words>https://example.com,ftp://files.example/a>,other words>", `[blocks] an address pasted over words links them; anything else replaces them (${addressed.slice(4).join()})`);

  // Folded headings. Two are named like parts of this page.
  const f = await fresh("Folds", [head(1, "Status"), para("one"), head(2, "Words"), para("two"), head(1, "Next"), para("three")]);
  const visible = async () => (await f.frame.locator(".editor > *").evaluateAll((all) => all.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent?.replace("▾", "")))).join("|");
  const fold = (name: string) => f.frame.locator(".editor > :is(h1, h2)", { hasText: name }).locator(".dg-fold-gutter");
  check((await f.frame.locator("#status").count()) === 1 && (await f.frame.locator("#words").count()) === 1, "[blocks] a heading called Status doesn't take the status line's place");
  await fold("Status").click();
  check((await visible()) === "Status|Next|three", `[blocks] the triangle hides everything under a heading, smaller headings too (${await visible()})`);
  await settled(f.frame);
  const folded = (await stored(f.id)).content ?? [];
  check(folded[0].attrs?.collapsed === true && words({ content: folded }) === "Status|one|Words|two|Next|three", "[blocks] the garden remembers it is folded, and keeps every word");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/folded.png` });
  const again = await mount(page, f.opened);
  check((await again.locator(".editor .dg-fold-hidden").count()) === 3 && ((await again.locator("#status").textContent()) ?? "") === "Saved", "[blocks] opened again, it is still folded");
  // Someone adds a line inside the folded part: it arrives, and nothing is opened or saved for it.
  await prisma.notePayload.update({ where: { contentId: f.id }, data: { tiptapJson: { type: "doc", content: [head(1, "Status", true), para("one"), para("theirs"), head(2, "Words"), para("two"), head(1, "Next"), para("three")] } as unknown as Prisma.InputJsonValue } });
  await again.locator(".editor p", { hasText: "three" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await settled(again);
  const met = (await stored(f.id)).content ?? [];
  check(words({ content: met }) === "Status|one|theirs|Words|two|Next|three!" && met[0].attrs?.collapsed === true, `[blocks] a change inside a folded part is kept and stays folded (${words({ content: met })})`);
  await again.locator(".dg-fold-gutter").first().click();
  check((await again.locator(".editor .dg-fold-hidden").count()) === 0, "[blocks] the triangle opens it again");
  await again.locator(".editor > h1", { hasText: "Next" }).locator(".dg-fold-gutter").click();
  await settled(again);
  const before = words(await stored(f.id));
  await clickBelow(again);
  await page.waitForTimeout(1500);
  check(words(await stored(f.id)) === before && (await again.locator(".editor .dg-fold-hidden").count()) === 1, "[blocks] clicking below a folded end adds nothing and opens nothing");
  check(errors.length === 0, `[blocks] no errors on the page ${errors.slice(0, 2).join(" | ")}`);
  await page.close();
};

/** Columns and tabs: writing in them, moving around them, and what the garden is left with. */
const layouts: Run = async ({ browser, call, folderId }) => {
  const page = await newHost(browser, call);
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  type Json = { type?: string; attrs?: Record<string, unknown>; text?: string; content?: Json[] };
  type View = Awaited<ReturnType<typeof mount>>;
  const settled = async (frame: View) => { await status(frame, "Editing", 1500); return status(frame, "Saved"); };
  const fresh = async (title: string, content?: object[]) => {
    const opened = await call("garden_open_editor", { title, parentId: folderId });
    const id = String(opened.structuredContent?.id);
    if (content) await prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content } as unknown as Prisma.InputJsonValue } });
    return { id, opened, frame: await mount(page, opened) };
  };
  const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  /** "columns(a|b) / tabs(One:a|Two:b) / words" */
  const shape = async (id: string) => {
    const words = (n: Json): string => n.text ?? (n.content ?? []).map(words).join("+");
    const part = (n: Json): string => (n.type === "tabPanel" ? `${n.attrs?.label}:` : "") + words(n);
    return ((JSON.parse(await jsonOf(id)) as Json).content ?? []).map((n) => (/columns|tabs/i.test(n.type ?? "") ? `${n.type}(${(n.content ?? []).map(part).join("|")})` : words(n))).join(" / ");
  };
  const first = async (id: string, type: string) => (JSON.parse(await jsonOf(id)) as Json).content?.find((n) => n.type === type);
  const act = (frame: View, label: string) => frame.locator("#blockbar button", { hasText: new RegExp(`^${label}$`) });
  const tab = (frame: View, name: string) => frame.locator('.tab-row [role="tab"]', { hasText: name });
  const is = async (id: string, want: string, label: string) => { const got = await shape(id); check(got === want, `[layouts] ${label} (${got})`); };

  // Columns, from nothing.
  const c = await fresh("Columns");
  await c.frame.locator(".editor").click();
  await page.keyboard.type("Intro");
  await c.frame.locator('.tools [aria-label="Columns"]').click();
  await page.keyboard.type("Left words", { delay: 3 });
  await page.keyboard.press("Tab");
  await page.keyboard.type("Right words", { delay: 3 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("## And a heading", { delay: 3 });
  await settled(c.frame);
  await is(c.id, "Intro / columns(Left words|Right words+And a heading) / ", "columns go under the line being written, and Tab goes to the next one");
  const made = await first(c.id, "columns");
  check(/^[0-9a-f-]{36}$/.test(String(made?.attrs?.blockId)) && made?.attrs?.columnCount === 2 && made.attrs.showContainer === false && made.attrs.gapSize === "medium", `[layouts] they are made as Thinketh makes them (${JSON.stringify(made?.attrs)})`);
  const edges = async () => c.frame.locator(".block-column").evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width)]; }));
  const [l, r] = await edges();
  check(l[1] === r[1] && r[0] > l[0] + l[2] && Math.abs(l[2] - r[2]) <= 1, `[layouts] side by side, and as wide as each other (${JSON.stringify([l, r])})`);
  await act(c.frame, "Add column").click();
  await page.keyboard.type("Third");
  await act(c.frame, "Add column").click();
  await page.keyboard.type("Fourth");
  check((await act(c.frame, "Add column").isDisabled()) && (await c.frame.locator('.tools [aria-label="Columns"]').isDisabled()), "[layouts] four is the most, and there are none inside one another");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/columns.png` });
  await c.frame.locator(".block-column", { hasText: "Third" }).click();
  await act(c.frame, "Delete column").click();
  await settled(c.frame);
  await is(c.id, "Intro / columns(Left words|Right words+And a heading|Fourth) / ", "columns are added beside the cursor and deleted");
  check((await first(c.id, "columns"))?.attrs?.columnCount === 3, "[layouts] and the note says how many there are");
  await page.keyboard.press("ControlOrMeta+z");
  await settled(c.frame);
  check((await shape(c.id)).includes("|Third|"), "[layouts] undo brings a deleted one back, words and all");
  await page.setViewportSize({ width: 360, height: 640 });
  const stack = await edges();
  check(stack.every((box, i) => box[0] === stack[0][0] && (i === 0 || box[1] > stack[i - 1][1])), "[layouts] on a phone they are under one another");
  await page.setViewportSize({ width: 760, height: 640 });
  await c.frame.locator(".editor > p").last().click();
  await page.keyboard.press("Backspace");
  check((await c.frame.locator(".block-column").count()) === 4 && (await c.frame.locator("#blockbar").isVisible()), "[layouts] Backspace on an empty line below goes back into them, and never makes another column");
  await page.keyboard.press("ControlOrMeta+z");

  const two = await fresh("Two columns", [{ type: "blockColumns", attrs: { blockId: "b1", columnCount: 2, columnBorder: "none" }, content: [{ type: "blockColumn", content: [para("keep"), para("this")] }, { type: "blockColumn", content: [para("not this")] }] }]);
  await two.frame.locator(".block-column-cell", { hasText: "not this" }).click();
  await act(two.frame, "Delete column").click();
  await settled(two.frame);
  await is(two.id, "keep / this", "with one column left, its words are ordinary text again");

  // Tabs, from nothing.
  const t = await fresh("Tabs");
  await t.frame.locator(".editor").click();
  await t.frame.locator('.tools [aria-label="Tabs"]').click();
  await page.keyboard.type("In the first", { delay: 3 });
  await tab(t.frame, "Tab 2").click();
  await page.keyboard.type("In the second", { delay: 3 });
  await tab(t.frame, "Tab 2").dblclick();
  await page.keyboard.type("Plans");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Well. ");
  await t.frame.locator(".tab-add").click();
  await page.keyboard.type("In the third");
  await settled(t.frame);
  await is(t.id, "tabs(Tab 1:In the first|Plans:Well. In the second|Tab 3:In the third) / ", "what is typed goes in the tab on show, through renaming and adding");
  const seen = async (frame: View) => (await frame.locator(".block-tab-panel").evaluateAll((all) => all.filter((e) => e.getClientRects().length > 0).map((e) => e.textContent))).join("|");
  check((await seen(t.frame)) === "In the third" && (await tab(t.frame, "Tab 3").getAttribute("aria-selected")) === "true", "[layouts] only one tab's words are shown, and its name says so");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/tabs.png` });
  await act(t.frame, "Rename tab").click();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  check((await t.frame.locator(".tab-row").textContent()) === "Tab 1PlansTab 3+", "[layouts] Escape leaves a name as it was");
  await act(t.frame, "Delete tab").click();
  await settled(t.frame);
  await is(t.id, "tabs(Tab 1:In the first|Plans:Well. In the second) / ", "a tab can be deleted");
  check((await seen(t.frame)) === "Well. In the second", "[layouts] and the one beside it is shown");
  await tab(t.frame, "Tab 1").click();
  await page.keyboard.press("ControlOrMeta+z");
  check((await seen(t.frame)) === "In the third", `[layouts] undoing shows the tab that came back (${await seen(t.frame)})`);
  await settled(t.frame);

  // Reading is not editing.
  const filled = (active: number) => [para("above"), { type: "tabs", attrs: { blockId: "t1", activeTab: active, tabStyle: "pills", showContainer: true }, content: ["One", "Two", "Three"].map((label) => ({ type: "tabPanel", attrs: { label }, content: [para(`${label} words`)] })) }, para("below")];
  const q = await fresh("Reading", filled(1));
  check((await seen(q.frame)) === "Two words", "[layouts] it opens on the tab Thinketh was left on");
  const saved = await saves(page);
  await tab(q.frame, "Three").click();
  check((await seen(q.frame)) === "Three words" && !(await q.frame.locator("#blockbar").isVisible()), "[layouts] a click turns to another tab, without moving a cursor that was somewhere else");
  await page.keyboard.press("Tab");
  await tab(q.frame, "Three").focus();
  await page.keyboard.press("ArrowRight");
  check((await seen(q.frame)) === "One words" && (await q.frame.evaluate(() => document.activeElement?.textContent)) === "One", "[layouts] so do the arrow keys on the names");
  await page.waitForTimeout(1600);
  check((await saves(page)) === saved, "[layouts] and none of that is saved as a change");
  await q.frame.locator(".editor p", { hasText: "above" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("~");
  await settled(q.frame);
  check(/Two:Two words\|Three:Three words/.test(await shape(q.id)) && !(await seen(q.frame)).includes("Two"), `[layouts] the arrow keys never type into a tab that isn't shown (${await shape(q.id)})`);
  // Someone turns to another tab and writes there, in Thinketh.
  await tab(q.frame, "One").click();
  await q.frame.locator(".block-tab-panel p", { hasText: "One" }).click();
  await page.keyboard.press("End");
  const theirs = JSON.parse(await jsonOf(q.id)) as Json;
  Object.assign(theirs.content?.[1].attrs ?? {}, { activeTab: 2 });
  theirs.content?.[1].content?.splice(2, 1, { type: "tabPanel", attrs: { label: "Third" }, content: [para("Three words, more")] });
  await page.keyboard.type(" mi");
  await prisma.notePayload.update({ where: { contentId: q.id }, data: { tiptapJson: theirs as unknown as Prisma.InputJsonValue } });
  await page.keyboard.type("ne");
  await settled(q.frame);
  const both = await shape(q.id);
  check(/One:One ~?words~? mine\|Two:Two words\|Third:Three words, more/.test(both) && !(await q.frame.locator("#banner").isVisible()), `[layouts] words in two tabs, written in two places, are both kept without a question (${both})`);
  await page.keyboard.type(", still");
  check((await seen(q.frame)) === "One ~words mine, still" && (await tab(q.frame, "Third").count()) === 1, `[layouts] and the tab being written in stays on show, cursor and all (${await seen(q.frame)})`);

  // A copied layout is a new one; its words are its own.
  await q.frame.locator(".editor > p", { hasText: "below" }).click({ position: { x: 1, y: 8 } });
  await page.keyboard.press("Backspace");
  check((await q.frame.locator(".block-tabs.ProseMirror-selectednode").count()) === 1, "[layouts] Backspace below tabs selects them, before it would delete them");
  const copy = await q.frame.locator(".editor").evaluate((e) => { const d = new DataTransfer(); e.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return d.getData("text/html"); });
  await q.frame.locator(".editor > p", { hasText: "below" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await q.frame.locator(".editor").evaluate((e, html) => { const d = new DataTransfer(); d.setData("text/html", html); e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, copy);
  await page.keyboard.type("!");
  await settled(q.frame);
  const ids = ((JSON.parse(await jsonOf(q.id)) as Json).content ?? []).filter((n) => n.type === "tabs").map((n) => n.attrs?.blockId);
  check(ids.length === 2 && ids[0] === "t1" && ids[1] !== "t1" && !!ids[1], `[layouts] pasted tabs get their own id (${ids.join()}) ${await shape(q.id)} ${ids.length === 2 ? "" : copy.slice(0, 300)}`);

  // The same, for someone who never touched a tab's name: theirs was simply the one on show.
  const u = await fresh("Unpicked", filled(0));
  await u.frame.locator(".block-tab-panel p", { hasText: "One" }).click();
  await page.keyboard.press("End");
  const turned = filled(1) as Json[];
  turned[1].content?.splice(1, 1, { type: "tabPanel", attrs: { label: "Two" }, content: [para("Two words, theirs")] });
  await prisma.notePayload.update({ where: { contentId: u.id }, data: { tiptapJson: { type: "doc", content: turned } as unknown as Prisma.InputJsonValue } });
  await u.frame.locator(".block-tab-panel", { hasText: "theirs" }).waitFor({ state: "attached" });
  await page.keyboard.type(" mine");
  await settled(u.frame);
  await is(u.id, "above / tabs(One:One words mine|Two:Two words, theirs|Three:Three words) / below", "a tab turned in Thinketh never moves the one being written in");
  const idle = await fresh("Idle", filled(0));
  await prisma.notePayload.update({ where: { contentId: idle.id }, data: { tiptapJson: { type: "doc", content: turned } as unknown as Prisma.InputJsonValue } });
  await idle.frame.locator(".block-tab-panel", { hasText: "theirs" }).waitFor();
  check((await seen(idle.frame)) === "Two words, theirs", "[layouts] someone only looking on is shown the tab turned to there");

  // In the dark, every setting drawn.
  const look = await mount(page, (await fresh("Look", [
    { type: "columns", attrs: { blockId: "x", columnCount: 3, columnBorder: "solid", showContainer: true }, content: ["One side", "The middle", "The other"].map((text) => ({ type: "column", content: [{ type: "heading", attrs: { level: 3, collapsed: false }, content: [{ type: "text", text }] }, para("Some words that take up more than one line.")] })) },
    ...filled(0).slice(1, 2),
    { type: "tabs", attrs: { blockId: "y", tabStyle: "boxed" }, content: [{ type: "tabPanel", attrs: { label: "Boxed" }, content: [para("words")] }, { type: "tabPanel", attrs: { label: "Other" }, content: [para("words")] }] },
  ])).opened, { context: { theme: "dark" } });
  check((await look.locator(".block-tabs").count()) === 2 && !(await look.locator("#blockbar").isVisible()), "[layouts] each style of tabs is drawn, with no actions until someone clicks in the text");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/layouts-dark.png` });
  check(errors.length === 0, `[layouts] no errors on the page ${errors.slice(0, 2).join(" | ")}`);
  await page.close();
};

/** Markdown as it is typed, and the look: the person's palette, the favicon, the height told to the app. */
const wearing: Run = async ({ browser, call, folderId, userId }) => {
  const page = await newHost(browser, call);
  page.setDefaultTimeout(8000);
  const shape = (node: { type?: string; attrs?: { checked?: boolean }; text?: string; content?: unknown[] }): string =>
    node.text ?? `${node.type}${node.attrs?.checked ? "+" : ""}(${(node.content ?? []).map((c) => shape(c as typeof node)).join(",")})`;
  const P = (t: string) => `paragraph(${t})`;
  const cases: Array<[string[], string]> = [
    [["> said"], `blockquote(${P("said")})`],
    [["[ ] one"], `taskList(taskItem(${P("one")}))`],
    [["[] one"], `taskList(taskItem(${P("one")}))`],
    [["- [ ] one", "two"], `taskList(taskItem(${P("one")}),taskItem(${P("two")}))`],
    [["- [x] done"], `taskList(taskItem+(${P("done")}))`],
    [["- a", "b", "[ ] c"], `bulletList(listItem(${P("a")}),listItem(${P("b")})),taskList(taskItem(${P("c")}))`],
    [["- see [ ] here"], `bulletList(listItem(${P("see [ ] here")}))`],
  ];
  for (const [index, [lines, want]] of cases.entries()) {
    const opened = await call("garden_open_editor", { title: `Typed ${index}`, parentId: folderId });
    const frame = await mount(page, opened);
    await frame.locator(".editor").click();
    for (const [i, line] of lines.entries()) {
      if (i) await page.keyboard.press("Enter");
      await page.keyboard.type(line, { delay: 3 });
    }
    await status(frame, "Editing", 1000);
    const saved = await status(frame, "Saved");
    const got = shape(JSON.parse(await jsonOf(String(opened.structuredContent?.id)))).replace(/^doc\((.*)\)$/, "$1");
    check(saved && got === want, `[wearing] typing ${lines.join(" ⏎ ")} is saved as ${want}${got === want ? "" : `, not ${got}`}`);
  }

  const levels = await call("garden_open_editor", { title: "Headings", parentId: folderId });
  const heads = await mount(page, levels);
  await heads.locator(".editor").click();
  const named: string[] = [];
  for (const level of [1, 2, 3, 4, 5, 6]) {
    await page.keyboard.type(`${"#".repeat(level)} Header ${level}`, { delay: 3 });
    named.push(await heads.locator("#style").evaluate((e) => (e as HTMLSelectElement).selectedOptions[0]?.text ?? ""));
    if (level < 6) await page.keyboard.press("Enter");
  }
  const sizes = await heads.locator(".editor :is(h1, h2, h3, h4, h5, h6)").evaluateAll((all) => all.map((h) => parseFloat(getComputedStyle(h).fontSize)));
  check(sizes.length === 6 && sizes.every((size, i) => i === 0 || sizes[i - 1] - size >= 1.5), `[wearing] six headings, six sizes (${sizes.join(", ")})`);
  check(named.join() === [1, 2, 3, 4, 5, 6].map((n) => `Heading ${n}`).join(), "[wearing] and the style menu names each one");
  await heads.selectOption("#style", "5");
  await status(heads, "Editing", 1000);
  const kept = (await status(heads, "Saved")) && (JSON.parse(await jsonOf(String(levels.structuredContent?.id))).content as Array<{ attrs?: { level?: number } }>).map((b) => b.attrs?.level).join();
  check(kept === "1,2,3,4,5,5", `[wearing] and the garden keeps them (${kept})`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/headings.png` });

  const opened = await call("garden_open_editor", { title: "Dressed", parentId: folderId });
  const id = String(opened.structuredContent?.id);
  // A bullet in the middle of a list, one level down: only its own line changes.
  const item = (t: string, ...more: object[]) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }, ...more] });
  await prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: { type: "doc", content: [{ type: "bulletList", content: [item("top", { type: "bulletList", content: [item("a"), item("b"), item("c")] })] }] } as unknown as Prisma.InputJsonValue } });
  let frame = await mount(page, opened);
  await frame.locator(".editor li li p", { hasText: "b" }).click({ position: { x: 1, y: 8 } });
  await page.keyboard.type("[ ] ", { delay: 3 });
  await page.keyboard.type("now ", { delay: 3 });
  await status(frame, "Editing", 1000);
  await status(frame, "Saved");
  const nested = shape(JSON.parse(await jsonOf(id)));
  check(nested.includes(`bulletList(listItem(${P("a")})),taskList(taskItem(${P("now b")})),bulletList(listItem(${P("c")}))`), `[wearing] a checkbox in the middle of a nested list leaves its neighbors alone ${nested}`);
  await frame.locator('.editor input[type="checkbox"]').click();
  await status(frame, "Editing", 1000);
  check((await status(frame, "Saved")) && (await jsonOf(id)).includes('"checked":true'), "[wearing] ticking a box is saved");

  const paper = () => frame.evaluate(() => [getComputedStyle(document.getElementById("app") as HTMLElement).backgroundColor, getComputedStyle(document.querySelector("header") as HTMLElement).backgroundColor].join(" "));
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  for (const palette of PALETTES) {
    await prisma.user.update({ where: { id: userId }, data: { settings: { ui: { palette: palette.id } } } });
    for (const theme of ["light", "dark"] as const) {
      frame = await mount(page, opened, { context: { theme } });
      const want = `${rgb(palette.surfaces[theme].base.bg)} ${rgb(palette.surfaces[theme].chrome.bg)}`;
      const got = await paper();
      if (got !== want) check(false, `[wearing] ${palette.id} ${theme} is ${got}, not ${want}`);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/look-${palette.id}-${theme}.png` });
    }
  }
  check(true, `[wearing] it wears each of the ${PALETTES.length} palettes, light and dark`);
  check((await frame.locator("header svg.mark").boundingBox())?.width === 28, "[wearing] the favicon is in the header");
  const row = async (...ids: string[]) => Promise.all(ids.map(async (id) => { const box = await frame.locator(id).boundingBox(); return box ? Math.round(box.y + box.height / 2) : -1; }));
  const level = (middles: number[]) => middles[0] > 0 && middles.every((y) => Math.abs(y - middles[0]) <= 2);
  check(level(await row("header svg.mark", "#title", "#expand", "#open")), "[wearing] the title sits beside the favicon, level with the actions");
  await page.setViewportSize({ width: 340, height: 640 });
  check(level(await row("header svg.mark", "#title")) && level(await row("#expand", "#open")) && (await row("#open"))[0] > (await row("#title"))[0] + 20, "[wearing] on a phone the actions move below them");
  await page.setViewportSize({ width: 760, height: 640 });

  // At exactly the height it asks for, nothing is cut off and no second scrollbar appears.
  const fits = async () => {
    const height = await inHost(page, (w) => Number(w.__log.filter((m) => m.method === "ui/notifications/size-changed").pop()?.params?.height));
    await page.evaluate((h) => { (document.getElementById("view") as HTMLElement).style.height = `${h}px`; }, height);
    return frame.evaluate(() => document.documentElement.scrollHeight <= document.documentElement.clientHeight && document.documentElement.clientHeight > 20);
  };
  await page.waitForTimeout(100);
  check(await fits(), "[wearing] the editor fits the height it asks for");
  frame = await mount(page, opened, { capabilities: {} });
  await page.waitForTimeout(100);
  check(await fits(), "[wearing] and so does a message");
  await page.close();
};

async function main() {
  await withPerson("browser", async ({ userId, folderId }) => {
    const call = await connectAs(userId);
    const browser = await chromium.launch();
    try {
      const all = { writing, trouble, together, live, shapes, blocks, layouts, wearing };
      const chosen = Object.entries(all).flatMap(([name, run]) => (!process.env.ONLY || process.env.ONLY === name ? [run] : []));
      const outcomes = await Promise.allSettled(chosen.map((run) => run({ browser, call, folderId, userId })));
      for (const outcome of outcomes) if (outcome.status === "rejected") check(false, `a scenario stopped: ${String(outcome.reason).slice(0, 400)}`);
    } finally {
      await browser.close();
    }
  });
  await prisma.$disconnect();
  finish("note editor browser smoke");
}

main().catch((error) => { console.error(error); process.exit(1); });
