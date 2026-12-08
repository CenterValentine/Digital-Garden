#!/usr/bin/env node
/**
 * DEV-ONLY renderer for garden_demo_render (LIVE-DEMOS-PLAN §14.3).
 *
 * Run as a child process by extensions/live-demos/server/render.ts when no
 * DEMO_RENDER_URL is set outside production. Reads a JSON context on stdin
 * ({ url, width, height, fullPage, maxHeight, timeoutMs }), opens the page in
 * the local Chromium that @playwright/test installs (a dev dependency for the
 * visual tests), and prints one JSON object (RawDemoRender) on stdout.
 *
 * It lives outside the app so no browser library is ever part of DG's build:
 * production renders through a browser service over HTTP instead.
 */

import { chromium } from "@playwright/test";

const input = await new Promise((resolve) => {
  let body = "";
  process.stdin.on("data", (chunk) => (body += chunk));
  process.stdin.on("end", () => resolve(body));
});
const context = JSON.parse(String(input));

const consoleErrors = [];
const failedRequests = [];
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: context.width, height: context.height }, deviceScaleFactor: 1 });
  page.on("console", (m) => {
    if (m.type() === "error" && consoleErrors.length < 30) consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => {
    if (consoleErrors.length < 30) consoleErrors.push(`Uncaught: ${e.message}`);
  });
  page.on("requestfailed", (r) => {
    if (failedRequests.length < 30) failedRequests.push({ url: r.url(), reason: r.failure()?.errorText ?? "failed" });
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && failedRequests.length < 30) failedRequests.push({ url: r.url(), status: r.status() });
  });
  let status;
  try {
    const response = await page.goto(context.url, { waitUntil: "networkidle", timeout: context.timeoutMs });
    status = response?.status();
  } catch {
    consoleErrors.push("The page didn't settle in time; the screenshot shows it as it was.");
  }
  await page.waitForTimeout(300);
  const height = context.fullPage
    ? Math.min(context.maxHeight, await page.evaluate(() => document.documentElement.scrollHeight).catch(() => context.height))
    : context.height;
  const image = await page.screenshot({
    type: "jpeg",
    quality: 70,
    clip: { x: 0, y: 0, width: context.width, height: Math.max(height, context.height) },
    fullPage: Boolean(context.fullPage),
  });
  const title = await page.title().catch(() => "");
  process.stdout.write(JSON.stringify({ screenshot: image.toString("base64"), title, finalUrl: page.url(), status, consoleErrors, failedRequests }));
} finally {
  await browser.close();
}
