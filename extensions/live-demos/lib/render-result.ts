/**
 * The one shape every render backend returns, and the one place it is made
 * safe to hand to an AI (LIVE-DEMOS-PLAN §14.3).
 *
 * Backends (Browserless over HTTP; a dev-only local script; later a Vercel
 * Sandbox) return a RawDemoRender. `finishRender` caps the lists and redacts
 * the draft address — a credential — from every URL and every message,
 * since Chrome quotes full URLs in console errors.
 *
 * Pure. Pinned by `pnpm demos:tools:check`.
 */

import { redactDraftText, redactDraftUrl } from "./redact";

export type DemoRenderWidth = "desktop" | "tablet" | "phone";

export const DEMO_RENDER_VIEWPORTS: Record<DemoRenderWidth, { width: number; height: number }> = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
};

/** A full-page capture stops here; tall pages are cut, not shrunk. */
export const MAX_CAPTURE_HEIGHT = 4000;
export const MAX_REPORTED = 30;

/** What a backend sends back, before redaction. */
export interface RawDemoRender {
  /** JPEG, base64. */
  screenshot?: string;
  title?: string;
  finalUrl?: string;
  status?: number;
  consoleErrors?: string[];
  failedRequests?: Array<{ url: string; status?: number; reason?: string }>;
}

export interface DemoRenderView {
  imageBase64: string;
  title: string;
  shown: string;
  status?: number;
  consoleErrors: string[];
  failedRequests: Array<{ url: string; status?: number; reason?: string }>;
}

/** Cap and redact. Returns null when the backend sent no screenshot. */
export function finishRender(raw: RawDemoRender): DemoRenderView | null {
  if (!raw.screenshot) return null;
  return {
    imageBase64: raw.screenshot,
    title: redactDraftText(raw.title ?? ""),
    shown: raw.finalUrl ? redactDraftUrl(raw.finalUrl) : "draft:/",
    status: typeof raw.status === "number" ? raw.status : undefined,
    consoleErrors: (raw.consoleErrors ?? []).slice(0, MAX_REPORTED).map((e) => redactDraftText(String(e)).slice(0, 500)),
    failedRequests: (raw.failedRequests ?? []).slice(0, MAX_REPORTED).map((r) => ({
      url: redactDraftUrl(String(r.url)),
      ...(typeof r.status === "number" ? { status: r.status } : {}),
      ...(r.reason ? { reason: redactDraftText(String(r.reason)).slice(0, 200) } : {}),
    })),
  };
}

/**
 * The Puppeteer function Browserless runs (`POST /function`). Self-contained
 * text: it executes inside the browser service, not in DG. Its `context` is
 * { url, width, height, fullPage, maxHeight, timeoutMs }.
 */
export const BROWSERLESS_RENDER_CODE = `export default async function ({ page, context }) {
  const consoleErrors = [];
  const failedRequests = [];
  page.on("console", (m) => { if (m.type() === "error" && consoleErrors.length < 30) consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => { if (consoleErrors.length < 30) consoleErrors.push("Uncaught: " + (e && e.message ? e.message : String(e))); });
  page.on("requestfailed", (r) => { if (failedRequests.length < 30) failedRequests.push({ url: r.url(), reason: (r.failure() && r.failure().errorText) || "failed" }); });
  page.on("response", (r) => { if (r.status() >= 400 && failedRequests.length < 30) failedRequests.push({ url: r.url(), status: r.status() }); });
  await page.setViewport({ width: context.width, height: context.height, deviceScaleFactor: 1 });
  let status;
  try {
    const response = await page.goto(context.url, { waitUntil: "networkidle0", timeout: context.timeoutMs });
    status = response ? response.status() : undefined;
  } catch (e) {
    consoleErrors.push("The page didn't settle in time; the screenshot shows it as it was.");
  }
  await new Promise((r) => setTimeout(r, 300));
  let height = context.height;
  if (context.fullPage) {
    height = Math.min(context.maxHeight, await page.evaluate(() => document.documentElement.scrollHeight).catch(() => context.height));
  }
  const screenshot = await page.screenshot({ type: "jpeg", quality: 70, encoding: "base64", clip: { x: 0, y: 0, width: context.width, height: Math.max(height, context.height) } });
  const title = await page.title().catch(() => "");
  return { screenshot, title, finalUrl: page.url(), status, consoleErrors, failedRequests };
}`;
