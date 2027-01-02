/** The chat note editor's View in a page, behind a fake chat app. Shared by its browser smokes. */
import type { Browser, Frame, Page } from "@playwright/test";
import { NOTE_EDITOR_HTML } from "@/lib/domain/mcp/cards/note-editor.generated";
import type { CallTool, ToolReply } from "./note-editor-harness";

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
      const rule = m.params.name === "garden_save_editor" ? window.__rule : window.__loadRule || "allow";
      if (rule === "deny") return send({ id: m.id, error: { code: -32000, message: "User denied the tool call" } });
      if (rule === "expired") return send({ id: m.id, error: { code: -32001, message: "401 Unauthorized: No valid MCP token" } });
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
export const CAPS = { serverTools: {}, openLinks: {}, viewState: { maxBytes: 65536 }, updateModelContext: {} };
export const CONTEXT = { theme: "light", displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] };

export interface HostWindow { __log: Array<{ at: number; method?: string; params?: Record<string, any>; id?: number; result?: unknown }>; __rule: string; __loadRule?: string; __held: Array<() => void>; __viewState: unknown; __send(m: unknown): void; __scenario: unknown } // eslint-disable-line @typescript-eslint/no-explicit-any -- loose JSON from the page
export const inHost = <T,>(page: Page, fn: (w: HostWindow) => T) => page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;
export const rule = (page: Page, value: string) => page.evaluate((v) => { (window as unknown as HostWindow).__rule = v; }, value);

export async function newHost(browser: Browser, call: CallTool, size = { width: 760, height: 640 }): Promise<Page> {
  const page = await browser.newPage({ viewport: size });
  await page.setContent("<!doctype html><body style='margin:0'></body>");
  await page.exposeFunction("__garden", call);
  await page.addScriptTag({ content: HOST });
  return page;
}

export async function mount(page: Page, result: ToolReply, over: { capabilities?: object; context?: object } = {}): Promise<Frame> {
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

export const status = (frame: Frame, want: string, timeout = 8000) =>
  frame.waitForFunction((t) => (document.getElementById("status")?.textContent ?? "").includes(t), want, { timeout }).then(() => true, () => false);
