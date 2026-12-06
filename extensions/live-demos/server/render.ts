import "server-only";

/**
 * garden_demo_render — the AI's "see" step (LIVE-DEMOS-PLAN §14.3). Opens the
 * demo's DRAFT in headless Chromium at a chosen width and returns a
 * screenshot, console errors and failed requests. Without it an AI writes a
 * mockup blind: a stylesheet that never loaded or a script that threw on
 * load looks fine in the source.
 *
 * Backends (the first that applies):
 *  - `DEMO_RENDER_CDP_URL` set → connect to a remote Chromium over CDP
 *    (a browserless-style endpoint). How production renders.
 *  - not production → launch the local Chromium Playwright installed
 *    (`pnpm exec playwright install chromium`). How dev renders.
 *  - otherwise → unavailable, said plainly.
 *
 * playwright-core is the official Playwright library without bundled
 * browsers; it is a server external package (next.config.ts), loaded only
 * when a render runs. The draft address is a credential: it never appears in
 * the result (the host is shown as "draft").
 */

import { mintDraftPreview, type DemoRecord } from "./service";
import { redactDraftText, redactDraftUrl } from "../lib/redact";
import { getDemoOrigin } from "./config";

export type DemoRenderWidth = "desktop" | "tablet" | "phone";

export const DEMO_RENDER_VIEWPORTS: Record<DemoRenderWidth, { width: number; height: number }> = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
};

/** A full-page screenshot stops here; tall pages are cut, not shrunk. */
const MAX_CAPTURE_HEIGHT = 4000;
const NAVIGATION_TIMEOUT_MS = 20_000;
const MAX_REPORTED = 30;

export type DemoRenderBackend = "cdp" | "local" | "none";

export function demoRenderBackend(): DemoRenderBackend {
  if (process.env.DEMO_RENDER_CDP_URL) return "cdp";
  if (process.env.NODE_ENV !== "production") return "local";
  return "none";
}

export interface DemoRenderResult {
  error?: string;
  /** JPEG bytes. */
  image?: Buffer;
  title?: string;
  /** The rendered path, with the draft host hidden. */
  shown?: string;
  status?: number;
  consoleErrors: string[];
  failedRequests: Array<{ url: string; status?: number; reason?: string }>;
  viewport?: { width: number; height: number };
}

export async function renderDemoDraft(
  demo: DemoRecord,
  userId: string,
  options: { path?: string; width?: DemoRenderWidth; fullPage?: boolean },
): Promise<DemoRenderResult> {
  const empty = { consoleErrors: [], failedRequests: [] };
  const backend = demoRenderBackend();
  if (backend === "none") {
    return { ...empty, error: "Rendering isn't set up on this server yet (DEMO_RENDER_CDP_URL). Publish and ask the user to look, or check the files with garden_demo_read." };
  }
  if (!getDemoOrigin()) return { ...empty, error: "Live Demos aren't configured on this server (LIVE_DEMOS_ORIGIN)." };

  const { url: draftBase } = await mintDraftPreview(demo, userId);
  const relative = (options.path ?? "").replace(/^\/+/, "");
  const target = new URL(relative, `${draftBase}/`).toString();
  const viewport = DEMO_RENDER_VIEWPORTS[options.width ?? "desktop"];

  const { chromium } = await import("playwright-core");
  const browser =
    backend === "cdp"
      ? await chromium.connectOverCDP(process.env.DEMO_RENDER_CDP_URL as string, { timeout: 15_000 })
      : await chromium.launch({ headless: true });
  const consoleErrors: string[] = [];
  const failedRequests: DemoRenderResult["failedRequests"] = [];
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      page.on("console", (message) => {
        if (message.type() === "error" && consoleErrors.length < MAX_REPORTED) consoleErrors.push(redactDraftText(message.text()).slice(0, 500));
      });
      page.on("pageerror", (error) => {
        if (consoleErrors.length < MAX_REPORTED) consoleErrors.push(redactDraftText(`Uncaught: ${error.message}`).slice(0, 500));
      });
      page.on("requestfailed", (request) => {
        if (failedRequests.length < MAX_REPORTED) {
          failedRequests.push({ url: redactDraftUrl(request.url()), reason: request.failure()?.errorText ?? "failed" });
        }
      });
      page.on("response", (response) => {
        if (response.status() >= 400 && failedRequests.length < MAX_REPORTED) {
          failedRequests.push({ url: redactDraftUrl(response.url()), status: response.status() });
        }
      });

      let status: number | undefined;
      try {
        const response = await page.goto(target, { waitUntil: "networkidle", timeout: NAVIGATION_TIMEOUT_MS });
        status = response?.status();
      } catch (error) {
        consoleErrors.push(redactDraftText(`The page didn't settle within ${NAVIGATION_TIMEOUT_MS / 1000}s (${error instanceof Error ? error.message.split("\n")[0] : "timeout"}); the screenshot shows it as it was.`));
      }
      await page.waitForTimeout(300);
      const fullHeight = options.fullPage
        ? Math.min(MAX_CAPTURE_HEIGHT, await page.evaluate(() => document.documentElement.scrollHeight).catch(() => viewport.height))
        : viewport.height;
      const image = await page.screenshot({
        type: "jpeg",
        quality: 70,
        clip: { x: 0, y: 0, width: viewport.width, height: Math.max(fullHeight, viewport.height) },
        fullPage: Boolean(options.fullPage),
      });
      const title = redactDraftText(await page.title().catch(() => ""));
      return { image, title, shown: redactDraftUrl(page.url()), status, consoleErrors, failedRequests, viewport };
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    // For a CDP connection this disconnects; it never closes a shared remote browser's other work.
    await browser.close().catch(() => undefined);
  }
}
