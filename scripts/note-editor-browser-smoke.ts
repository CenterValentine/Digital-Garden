/**
 * The chat note editor's real View in headless Chromium, in a sandboxed iframe, with a
 * FAKE host in front and the REAL MCP server and database behind. What this proves is
 * the View and the garden; it proves nothing about any particular chat app.
 *
 * Needs Playwright's Chromium and local Postgres, so it is not in the `build` chain.
 *
 *   pnpm note-editor:browser-smoke        # optional: SHOTS=/some/dir for screenshots
 */
import { chromium, type Browser, type Page } from "@playwright/test";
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
      const outcomes = await Promise.allSettled([writing, trouble, together, shapes, wearing].map((run) => run({ browser, call, folderId, userId })));
      for (const outcome of outcomes) if (outcome.status === "rejected") check(false, `a scenario stopped: ${String(outcome.reason).slice(0, 400)}`);
    } finally {
      await browser.close();
    }
  });
  await prisma.$disconnect();
  finish("note editor browser smoke");
}

main().catch((error) => { console.error(error); process.exit(1); });
