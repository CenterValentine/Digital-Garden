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
}

const HOST_SCRIPT = `
  window.__log = [];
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
      (window as unknown as { __log: unknown[]; __scenario: unknown }).__log = [];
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
    check(!!init && "appCapabilities" in init && "clientInfo" in init, "the View's ui/initialize carried appCapabilities and clientInfo");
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
