/**
 * Note-card browser smoke (MCP-APPS-PLAN §2): runs the REAL View in headless
 * Chromium, inside a sandboxed iframe, against a fake MCP Apps host that
 * speaks the spec's postMessage protocol. `mcp:apps:check` reads the View's
 * source; this proves it behaves.
 *
 * Needs Playwright's Chromium (`pnpm exec playwright install chromium`), so it
 * is NOT in the `build` chain. Run it after changing `note-card.ts`:
 *
 *   pnpm mcp-apps:smoke
 *
 * Scenarios: the handshake and a normal card; a renamed item; a trashed item;
 * the edit review (Keep, Revert, refusals, deadline, no-tools host);
 * hostile links; a message from a sibling frame (must be ignored); a title that
 * looks like HTML (must stay text); a host with no optional capabilities;
 * size reports; teardown.
 */
import { chromium, type Frame, type Page } from "@playwright/test";
import { NOTE_CARD_HTML } from "@/lib/domain/mcp/cards/note-card";

const OPEN = "https://garden.example/open/0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";
const ID = "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";

let failures = 0;
function check(pass: boolean, label: string): void {
  if (!pass) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

interface Scenario {
  hostCapabilities: Record<string, unknown>;
  result: Record<string, unknown>;
  status?: Record<string, unknown>;
  /** The host answers ui/initialize with a JSON-RPC error. */
  refuseInit?: boolean;
  /** The host never answers ui/initialize at all. */
  silentInit?: boolean;
}

const HOST_SCRIPT = `
  window.__log = [];
  window.__refusals = [];
  window.__scenario = null;
  const frame = () => document.getElementById("view").contentWindow;
  const send = (m) => frame().postMessage(m, "*");
  window.addEventListener("message", (e) => {
    if (e.source !== frame()) return;
    const m = e.data;
    window.__log.push(m);
    const sc = window.__scenario;
    if (!sc || !m || m.jsonrpc !== "2.0") return;
    if (m.method === "ui/initialize") {
      // A strict host: the typed contract (ext-apps src/spec.types.ts,
      // McpUiInitializeRequest) requires appInfo{name,version}, appCapabilities
      // and protocolVersion. A request missing any of them is refused with a
      // JSON-RPC error and the View never gets its handshake. (Whether a real
      // host answers with an error or drops the request is unverified; either
      // way the View is left waiting, which is what the timeout card is.)
      if (sc.silentInit) return;
      if (sc.refuseInit) {
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32600, message: "host says no" } });
        return;
      }
      const p = m.params || {};
      const bad = [];
      if (!p.appInfo || typeof p.appInfo.name !== "string" || typeof p.appInfo.version !== "string") bad.push("appInfo");
      if (!p.appCapabilities || typeof p.appCapabilities !== "object") bad.push("appCapabilities");
      if (typeof p.protocolVersion !== "string") bad.push("protocolVersion");
      if (bad.length) {
        window.__refusals.push(bad.join(","));
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params: " + bad.join(", ") } });
        return;
      }
      send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2026-01-26", hostCapabilities: sc.hostCapabilities, hostInfo: { name: "fake-host", version: "0" }, hostContext: { theme: "dark", styles: { variables: { "--color-text-primary": "rgb(1, 2, 3)", "not a var": "x", "--color-evil": "url(https://x.example/y)" } } } } });
    } else if (m.method === "ui/notifications/initialized") {
      send({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: sc.result });
    } else if (m.method === "tools/call") {
      send({ jsonrpc: "2.0", id: m.id, result: { content: [], structuredContent: sc.status } });
    } else if (m.method === "ui/open-link") {
      send({ jsonrpc: "2.0", id: m.id, result: {} });
    }
  });
`;

async function mount(page: Page, scenario: Scenario): Promise<Frame> {
  await page.evaluate(
    ({ html, scenario: sc }) => {
      document.body.innerHTML = "";
      (window as unknown as { __log: unknown[]; __refusals: string[]; __scenario: unknown }).__log = [];
      (window as unknown as { __refusals: string[] }).__refusals = [];
      (window as unknown as { __scenario: unknown }).__scenario = sc;
      const f = document.createElement("iframe");
      f.id = "view";
      f.setAttribute("sandbox", "allow-scripts");
      f.srcdoc = html;
      document.body.appendChild(f);
    },
    { html: NOTE_CARD_HTML, scenario }
  );
  const handle = await page.waitForSelector("#view");
  const frame = await handle.contentFrame();
  if (!frame) throw new Error("no frame");
  return frame;
}

const logOf = (page: Page) => page.evaluate(() => (window as unknown as { __log: Array<Record<string, unknown>> }).__log);
const result = (title: string, openUrl: string | undefined, extra: Record<string, unknown> = {}) => ({
  content: [{ type: "text", text: "Open in the garden: x" }],
  structuredContent: { id: ID, ...(openUrl ? { openUrl } : {}) },
  _meta: { "garden/card": { id: ID, type: "note", title, path: ["Travel", "2027"], updatedAt: "2026-12-13T10:00:00.000Z", ...extra } },
});

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: HOST_SCRIPT });
  // The iframe's console reaches the page's console in Playwright, as it does
  // in the host app's log. A silent handshake failure is how the timeout card hid.
  const consoleLines: string[] = [];
  page.on("console", (m) => consoleLines.push(m.type() + ": " + m.text()));
  const full = { openLinks: {}, serverTools: {} };

  // 1. A normal card, a status that renames it, a click through ui/open-link.
  {
    const frame = await mount(page, { hostCapabilities: full, result: result("Trip plan", OPEN), status: { state: "ok", title: "Trip plan v2", path: ["Travel", "2028"] } });
    await frame.waitForFunction(() => document.getElementById("title")?.textContent === "Trip plan v2", null, { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#title").textContent()) === "Trip plan v2", "a renamed item shows its current title");
    check((await frame.locator("#where").textContent()) === "In Travel / 2028", "a moved item shows its current trail");
    check(((await frame.locator("#when").textContent()) ?? "").startsWith("Edited "), "the card says when the item was edited");
    check((await frame.locator("#open").getAttribute("href")) === OPEN, "Open points at the launcher link");
    check((await frame.locator("#open").getAttribute("aria-disabled")) === "false", "Open is enabled");
    check((await frame.locator(".icon svg.on").getAttribute("data-type")) === "note", "the note icon is showing");
    check(((await frame.locator("#note").getAttribute("hidden")) ?? null) !== null, "no status note for a healthy item");
    check((await frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-text-primary").trim())) === "rgb(1, 2, 3)", "a host colour variable is applied");
    check((await frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-evil").trim())) === "", "a host variable carrying url() is refused");
    await frame.locator("#open").click();
    await page.waitForTimeout(200);
    const log = await logOf(page);
    const init = log.find((m) => m.method === "ui/initialize")?.params as Record<string, unknown> | undefined;
    const appInfo = init?.appInfo as { name?: unknown; version?: unknown } | undefined;
    check(!!init && typeof appInfo?.name === "string" && typeof appInfo?.version === "string", "the View's ui/initialize named itself in appInfo{name,version}");
    check(!!init && typeof init.appCapabilities === "object" && init.appCapabilities !== null, "the View's ui/initialize carried appCapabilities");
    check(!!init && typeof init.protocolVersion === "string", "the View's ui/initialize carried protocolVersion");
    check(((await page.evaluate(() => (window as unknown as { __refusals: string[] }).__refusals)) ?? []).length === 0, "the strict host refused no handshake");
    check(log.some((m) => m.method === "ui/notifications/initialized"), "the View announced initialized");
    const open = log.find((m) => m.method === "ui/open-link");
    check((open?.params as { url?: string } | undefined)?.url === OPEN, "clicking Open asks the host to open the launcher link");
    check(log.some((m) => m.method === "ui/notifications/size-changed" && Number((m.params as { height?: number }).height) > 20), "the View reported a real size");
    const call = log.find((m) => m.method === "tools/call");
    check((call?.params as { name?: string } | undefined)?.name === "garden_item_status", "the View asked the garden for the item's status");

    // Teardown is answered.
    await page.evaluate(() => {
      (document.getElementById("view") as HTMLIFrameElement).contentWindow?.postMessage({ jsonrpc: "2.0", id: 9001, method: "ui/resource-teardown", params: {} }, "*");
    });
    await page.waitForTimeout(200);
    const after = await logOf(page);
    check(after.some((m) => m.id === 9001 && JSON.stringify(m.result) === "{}"), "ui/resource-teardown is answered with an empty result");
  }

  // 2. Trashed.
  {
    const frame = await mount(page, { hostCapabilities: full, result: result("Old plan", OPEN), status: { state: "trashed", title: "Old plan" } });
    await frame.waitForFunction(() => document.getElementById("note")?.textContent === "This item is in the trash.", null, { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#note").textContent()) === "This item is in the trash.", "a trashed item says so");
    check((await frame.locator("#open").getAttribute("aria-disabled")) === "true", "Open is disabled for a trashed item");
    check((await frame.locator("#open").getAttribute("href")) === null, "a trashed item has no link to follow");
  }

  // 3. Gone.
  {
    const frame = await mount(page, { hostCapabilities: full, result: result("Plan", OPEN), status: { state: "gone" } });
    await frame.waitForFunction(() => document.getElementById("note")?.textContent === "This item is no longer available.", null, { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#note").textContent()) === "This item is no longer available.", "a gone item says so");
    check((await frame.locator("#open").getAttribute("aria-disabled")) === "true", "Open is disabled for a gone item");
  }

  // 4. Hostile links never become an Open target.
  for (const bad of ["https://evil.example/steal", "javascript:alert(1)", "https://garden.example/not-open/x", "data:text/html,hi", "file:///open/0b9a1c52", "ftp://garden.example/open/0b9a1c52"]) {
    const frame = await mount(page, { hostCapabilities: {}, result: result("Plan", bad) });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#open").getAttribute("href")) === null, `Open refuses ${bad}`);
    check((await frame.locator("#open").getAttribute("aria-disabled")) === "true", `Open is disabled for ${bad}`);
  }

  // 5. A title that looks like HTML stays text.
  {
    const frame = await mount(page, { hostCapabilities: {}, result: result('<img src=x onerror="alert(1)">', OPEN) });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#title").textContent()) === '<img src=x onerror="alert(1)">', "an HTML-looking title is shown as text");
    check((await frame.locator("img").count()) === 0, "no element was created from a title");
  }

  // 6. A host with no optional capabilities: no status call, plain link.
  {
    const frame = await mount(page, { hostCapabilities: {}, result: result("Plan", OPEN) });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    const log = await logOf(page);
    check(!log.some((m) => m.method === "tools/call"), "a host without serverTools gets no status call");
    check((await frame.locator("#open").getAttribute("href")) === OPEN, "a host without openLinks still gets a working link");
    check((await frame.locator("#open").getAttribute("target")) === "_blank" && (await frame.locator("#open").getAttribute("rel")) === "noopener noreferrer", "the plain link opens in a new tab with noopener");
    await frame.locator("#open").click();
    await page.waitForTimeout(200);
    check(!(await logOf(page)).some((m) => m.method === "ui/open-link"), "a host without openLinks is never sent ui/open-link");

    // A forged message from a sibling frame is ignored. (This host offers no
    // status call, so nothing would repaint the card over a forgery.)
    await page.evaluate(() => {
      const s = document.createElement("iframe");
      s.setAttribute("sandbox", "allow-scripts");
      s.srcdoc = `<script>window.top.frames[0].postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",params:{structuredContent:{id:"x",title:"FORGED",openUrl:"https://garden.example/open/forged"},_meta:{"garden/card":{id:"x",type:"note",title:"FORGED",path:[],updatedAt:null}}}},"*")<\/script>`;
      document.body.appendChild(s);
    });
    await page.waitForTimeout(300);
    check((await frame.locator("#title").textContent()) === "Plan", "a message from a sibling frame is ignored");

  }

  // 7. A result with no card facts but a link still draws a card from structuredContent.
  {
    const frame = await mount(page, { hostCapabilities: {}, result: { content: [], structuredContent: { id: ID, title: "From structured", openUrl: OPEN } } });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#title").textContent()) === "From structured", "without card facts the card falls back to structuredContent");
  }

  // 7b. The person chose the desktop app, so openUrl is the app scheme: a host won't open that from a
  // card, so the card follows the https launcher link beside it. An app link with nothing beside it stays blocked.
  {
    const LAUNCHER = OPEN;
    const appLink = `digitalgarden://open/${ID}`;
    const withBoth = { content: [], structuredContent: { id: ID, title: "App choice", openUrl: appLink, openUrls: { desktop: appLink, launcher: LAUNCHER } } };
    const frame = await mount(page, { hostCapabilities: {}, result: withBoth });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#open").getAttribute("href")) === LAUNCHER, "an app-scheme openUrl falls back to the https launcher link beside it");
    const alone = await mount(page, { hostCapabilities: {}, result: { content: [], structuredContent: { id: ID, title: "App only", openUrl: appLink } } });
    await alone.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await alone.locator("#open").getAttribute("href")) === null, "an app-scheme link with no https link beside it is never followed from a card");
  }

  // 8. The edit review: Keep, Revert, refusals, a host that can't call tools, an expired window.
  const NOW = Date.now();
  const edit = (over: Record<string, unknown> = {}) => ({
    version: 7, mode: "append", at: new Date(NOW).toISOString(), until: new Date(NOW + 3_600_000).toISOString(),
    expect: "abc123", blocksBefore: 1, blocksAfter: 3, charsBefore: 10, charsAfter: 40, ...over,
  });
  const editResult = (e: Record<string, unknown>) => ({ ...result("Trip plan", OPEN), _meta: { ...result("Trip plan", OPEN)._meta, "garden/edit": e } });
  const sendInput = (args: Record<string, unknown>) =>
    page.evaluate((a) => (document.getElementById("view") as HTMLIFrameElement).contentWindow?.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: a } }, "*"), args);
  const callsOf = async (name: string) => (await logOf(page)).filter((m) => m.method === "tools/call" && (m.params as { name?: string }).name === name);
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit()), status: { state: "ok", title: "Trip plan", path: ["Travel"], reverted: true } });
    await sendInput({ id: ID, mode: "append", content: "<b>New</b> line **bold**" });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check(((await frame.locator("#what").textContent()) ?? "").includes("Appended to the note") && ((await frame.locator("#what").textContent()) ?? "").includes("1 \u2192 3 blocks"), "an edit card says what happened and how many blocks");
    check((await frame.locator("#added").textContent()) === "<b>New</b> line **bold**", "what the AI added is shown as plain text");
    check((await frame.locator("#added b").count()) === 0, "added text never becomes elements");
    check((await frame.locator("#actions").getAttribute("hidden")) === null, "Keep and Revert are offered inside the deadline");
    check(((await frame.locator("#until").textContent()) ?? "").startsWith("Revert available until"), "the card names the deadline");
    await frame.locator("#revert").click();
    await page.waitForTimeout(300);
    const calls = await callsOf("garden_revert_edit");
    check(calls.length === 1, "Revert makes exactly one call");
    check(JSON.stringify((calls[0]?.params as { arguments?: unknown } | undefined)?.arguments) === JSON.stringify({ id: ID, version: 7, expect: "abc123" }), "Revert sends the id, version and fingerprint it was given");
    await frame.waitForFunction(() => document.getElementById("until")?.textContent?.startsWith("Reverted"), null, { timeout: 3000 }).catch(() => undefined);
    check(((await frame.locator("#until").textContent()) ?? "").startsWith("Reverted"), "a successful revert says so");
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "the buttons go away after a revert");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit()), status: { reverted: false, refused: true, reason: "You've edited this note since \u2014 open it to review.", decision: "edited-since" } });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    await frame.locator("#revert").click();
    await frame.waitForFunction(() => document.getElementById("until")?.textContent?.includes("edited this note since"), null, { timeout: 3000 }).catch(() => undefined);
    check(((await frame.locator("#until").textContent()) ?? "").includes("edited this note since"), "a refusal is shown in the garden's own words");
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "an answer that can't change is not offered again");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit()), status: { reverted: false, reason: "Try later." } });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    await frame.locator("#revert").click();
    await frame.waitForFunction(() => document.getElementById("until")?.textContent === "Try later.", null, { timeout: 3000 }).catch(() => undefined);
    check((await frame.locator("#actions").getAttribute("hidden")) === null && (await frame.locator("#revert").isEnabled()), "an unsettled refusal leaves Revert available to try again");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit()), status: { state: "ok", title: "Trip plan" } });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    await frame.locator("#keep").click();
    check(((await frame.locator("#until").textContent()) ?? "") === "Kept.", "Keep says Kept");
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "Keep closes the choice");
    await page.waitForTimeout(300);
    check((await callsOf("garden_revert_edit")).length === 0, "Keep calls nothing that changes the note");
  }
  {
    const frame = await mount(page, { hostCapabilities: {}, result: editResult(edit()) });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "a host that can't call the garden's tools gets no Revert");
    check(((await frame.locator("#until").textContent()) ?? "").startsWith("Open the note to review"), "that host's card sends the reader to the note");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit({ until: new Date(NOW - 1000).toISOString() })) });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "after the deadline the card never offers a revert that would fail");
    check(((await frame.locator("#until").textContent()) ?? "").includes("no longer kept"), "and says why");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: editResult(edit({ version: null, expect: "" })) });
    await frame.waitForSelector("#review:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#actions").getAttribute("hidden")) !== null, "an edit with no earlier copy offers no Revert");
  }
  {
    const frame = await mount(page, { hostCapabilities: full, result: result("Trip plan", OPEN), status: { state: "ok", title: "Trip plan" } });
    await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 }).catch(() => undefined);
    check((await frame.locator("#review").getAttribute("hidden")) !== null, "a plain card (no edit) shows no review section");
  }

  // 9. A host that refuses, or never answers, the handshake: the card draws
  // nothing (there is nothing true to draw) but says why in its console.
  {
    consoleLines.length = 0;
    const frame = await mount(page, { hostCapabilities: full, result: result("Trip plan", OPEN), refuseInit: true });
    await page.waitForTimeout(400);
    check((await frame.locator("#card").getAttribute("hidden")) !== null, "a host that refuses the handshake gets no half-drawn card");
    check(consoleLines.some((l) => l.startsWith("error:") && l.includes("refused ui/initialize") && l.includes("host says no")), "a refused handshake is reported in the console, with the host's reason");
    check(!(await logOf(page)).some((m) => m.method === "ui/notifications/initialized"), "a refused handshake never announces initialized");
  }
  {
    consoleLines.length = 0;
    await mount(page, { hostCapabilities: full, result: result("Trip plan", OPEN), silentInit: true });
    await page.waitForTimeout(3600);
    check(consoleLines.some((l) => l.startsWith("warning:") && l.includes("no reply to ui/initialize")), "a host that never answers the handshake gets a console warning within seconds");
  }

  await browser.close();
  if (failures > 0) {
    console.error(`\nmcp-apps:smoke — ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("mcp-apps:smoke — the View handshakes, renders, tracks trash/rename, refuses hostile links and forged messages, and answers teardown");
}

main().catch((error) => {
  console.error("mcp-apps:smoke crashed:", error);
  process.exit(1);
});
