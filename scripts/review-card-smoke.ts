/**
 * Review-card browser smoke: runs the REAL View in headless Chromium, inside a
 * sandboxed iframe, against a fake MCP Apps host. `mcp:flashcards:check` reads
 * the View's source; this proves it behaves.
 *
 * Needs Playwright's Chromium, so it is NOT in the `build` chain.
 *
 *   pnpm mcp-apps:review-smoke            # optional: SHOTS=/some/dir for screenshots
 */
import { chromium, type Frame, type Page } from "@playwright/test";
import { REVIEW_CARD_HTML } from "@/lib/domain/mcp/cards/review-card";

let failures = 0;
function check(pass: boolean, label: string): void {
  console.log(`  ${pass ? "✓" : "✗"} ${label}`);
  if (!pass) failures++;
}

interface Scenario {
  hostCapabilities: Record<string, unknown>;
  result: Record<string, unknown>;
  /** One answer per tools/call, in order. null = a JSON-RPC error. */
  replies?: Array<Record<string, unknown> | null>;
  theme?: string;
}

const HOST_SCRIPT = `
  window.__log = [];
  const frame = () => document.getElementById("view").contentWindow;
  const send = (m) => frame().postMessage(m, "*");
  window.addEventListener("message", (e) => {
    if (e.source !== frame()) return;
    const m = e.data;
    window.__log.push(m);
    const sc = window.__scenario;
    if (!sc || !m || m.jsonrpc !== "2.0") return;
    if (m.method === "ui/initialize") {
      const p = m.params || {};
      if (!p.appInfo || !p.appCapabilities || typeof p.protocolVersion !== "string") {
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Invalid params" } });
        return;
      }
      send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2026-01-26", hostCapabilities: sc.hostCapabilities, hostInfo: { name: "fake-host", version: "0" }, hostContext: { theme: sc.theme || "light" } } });
    } else if (m.method === "ui/notifications/initialized") {
      send({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: sc.result });
    } else if (m.method === "tools/call") {
      const reply = sc.replies.shift();
      if (reply === null || reply === undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "offline" } });
      else send({ jsonrpc: "2.0", id: m.id, result: { content: [], structuredContent: reply } });
    } else if (m.method === "ui/update-model-context") {
      send({ jsonrpc: "2.0", id: m.id, result: {} });
    }
  });
`;

const face = (n: number, prompt: string, answer: string) => ({
  id: `card-${n}`, stamp: "0-0", shownSide: "front", promptLabel: "Question", prompt, answerLabel: "Answer", answer,
});
const result = {
  content: [{ type: "text", text: "3 cards" }],
  _meta: { "garden/review": { appOnly: 2, cards: [face(1, "Capital of France?", "Paris"), face(2, "<img src=x onerror=alert(1)>", "Stays text"), face(3, "Capital of Peru?", "Lima")] } },
};
const full = { serverTools: {}, updateModelContext: {} };

type Msg = { method?: string; params?: { name?: string; arguments?: Record<string, unknown>; content?: Array<{ text: string }> } };

async function mount(page: Page, scenario: Scenario): Promise<Frame> {
  await page.evaluate(
    ({ html, sc }) => {
      document.body.innerHTML = "";
      const w = window as unknown as { __log: unknown[]; __scenario: unknown };
      w.__log = [];
      w.__scenario = sc;
      const f = document.createElement("iframe");
      f.id = "view";
      f.setAttribute("sandbox", "allow-scripts");
      f.style.cssText = "width:560px;height:330px;border:0";
      f.srcdoc = html;
      document.body.appendChild(f);
    },
    { html: REVIEW_CARD_HTML, sc: scenario }
  );
  const frame = await (await page.waitForSelector("#view")).contentFrame();
  if (!frame) throw new Error("no frame");
  await frame.waitForSelector("#card:not([hidden])", { timeout: 5000 });
  return frame;
}

const logOf = (page: Page) => page.evaluate(() => (window as unknown as { __log: unknown[] }).__log) as Promise<Msg[]>;
const calls = async (page: Page) => (await logOf(page)).filter((m) => m.method === "tools/call");
const textOf = (frame: Frame, id: string) => frame.locator(`#${id}`).textContent();
const waitText = (frame: Frame, id: string, part: string) =>
  frame.waitForFunction(([i, t]) => (document.getElementById(i)?.textContent ?? "").includes(t), [id, part], { timeout: 4000 }).then(() => true, () => false);

async function main() {
  const shots = process.env.SHOTS;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 600, height: 360 } });
  await page.setContent("<!doctype html><body style='margin:0'></body>");
  await page.addScriptTag({ content: HOST_SCRIPT });
  let dialogs = 0;
  page.on("dialog", (d) => { dialogs++; void d.dismiss(); });

  console.log("A session, with one failed save");
  {
    const frame = await mount(page, { hostCapabilities: full, result, replies: [{ recorded: true, dueIn: "in 4 days" }, null, { recorded: false, reason: "already-graded" }, { recorded: true, dueIn: "in 1 minute" }] });
    check((await textOf(frame, "progress")) === "Card 1 of 3" && (await textOf(frame, "prompt")) === "Capital of France?", "shows the first prompt");
    check(!(await frame.locator("#answer").isVisible()) && !(await frame.locator('[data-rating="good"]').isVisible()), "answer and ratings are hidden before flipping");
    check(((await textOf(frame, "note")) ?? "").includes("2 picture or sound cards"), "says which cards wait in the app");
    if (shots) await page.screenshot({ path: `${shots}/review-front.png` });
    await frame.locator("#prompt").click();
    await page.keyboard.press("3");
    check((await calls(page)).length === 0, "a number before flipping rates nothing");
    await page.keyboard.press(" ");
    check(await frame.locator("#answer").isVisible(), "space shows the answer");
    if (shots) await page.screenshot({ path: `${shots}/review-back.png` });
    await page.keyboard.press("3");
    check(await waitText(frame, "note", "Back in 4 days."), "a recorded rating says when the card returns");
    const [call] = await calls(page);
    check(call.params?.name === "garden_grade_flashcard" && call.params.arguments?.cardId === "card-1" && call.params.arguments.rating === "good" && call.params.arguments.userSaid === "good" && call.params.arguments.stamp === "0-0", "3 sends Good for that card, with its stamp");
    check((await textOf(frame, "prompt")) === "<img src=x onerror=alert(1)>" && dialogs === 0, "markup on a card stays text");
    await frame.locator("#flip").click();
    await frame.locator('[data-rating="again"]').click();
    check((await waitText(frame, "note", "retry")) && (await textOf(frame, "progress")) === "Card 2 of 3", "a failed save keeps the same card");
    await frame.locator('[data-rating="again"]').click();
    check(await waitText(frame, "note", "already reviewed"), "a retry that had already landed moves on");
    await frame.locator("#flip").click();
    await frame.locator('[data-rating="again"]').click();
    check(await waitText(frame, "progress", "Session done"), "ends after the last card");
    check(((await textOf(frame, "note")) ?? "").startsWith("2 reviewed (again 1, hard 0, good 1, easy 0)."), "counts only what was recorded");
    const contexts = (await logOf(page)).filter((m) => m.method === "ui/update-model-context").map((m) => m.params?.content?.[0].text ?? "");
    const last = contexts.at(-1) ?? "";
    check(last.includes("2 of 3 reviewed") && last.includes("Capital of Peru?") && !/Paris|Lima/.test(contexts.join()), "tells the assistant counts and hard prompts, never an answer");
    if (shots) await page.screenshot({ path: `${shots}/review-done.png` });
  }

  console.log("\nA host that can't call tools, in dark");
  {
    const frame = await mount(page, { hostCapabilities: {}, result, theme: "dark" });
    await frame.locator("#flip").click();
    check((await frame.locator("#answer").isVisible()) && !(await frame.locator('[data-rating="good"]').isVisible()), "flips, but offers no rating buttons");
    check(((await textOf(frame, "note")) ?? "").includes("in the chat"), "says to rate in the chat");
    if (shots) await page.screenshot({ path: `${shots}/review-no-tools-dark.png` });
  }

  await browser.close();
  console.log(`\nreview-card smoke: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
