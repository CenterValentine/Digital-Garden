import "server-only";

/**
 * garden_demo_render — the AI's "see" step (LIVE-DEMOS-PLAN §14.3), for AIs
 * with no browser of their own (phone, claude.ai, Claude Desktop chats).
 *
 * DG ships NO browser library: a headless browser is its own program, and
 * packaging one into the app made Vercel's build run out of memory. Backends,
 * tried in order until one returns a screenshot:
 *  1. `DEMO_RENDER_URL` (+ `DEMO_RENDER_TOKEN`) → a Browserless service over
 *     HTTP (`POST /function`), e.g. a container on the owner's home server.
 *     Free, so it goes first.
 *  2. Vercel Sandbox (./sandbox-render.ts) — only when the owner switched it
 *     on in the admin panel (default OFF, D25) and the month's sandbox wall
 *     allows. Catches a home server that's down.
 *  3. Outside production, Playwright from the visual tests in a child process.
 * None answered → `unavailable`, and the tool falls back to the browser-free
 * check.
 *
 * Every backend returns the same RawDemoRender; `finishRender` (lib) redacts
 * the draft address before anything reaches the AI, and every failure reason
 * goes through `redactDraftText` (a browser's error can quote the URL).
 */

import { spawn } from "node:child_process";
import {
  BROWSERLESS_RENDER_CODE,
  DEMO_RENDER_VIEWPORTS,
  MAX_CAPTURE_HEIGHT,
  PLAYWRIGHT_RENDER_CODE,
  finishRender,
  type DemoRenderView,
  type DemoRenderWidth,
  type RawDemoRender,
} from "../lib/render-result";
import { redactDraftText } from "../lib/redact";
import { getDemoOrigin } from "./config";
import { renderInSandbox, sandboxRenderAvailability } from "./sandbox-render";
import { mintDraftPreview, type DemoRecord } from "./service";

export type { DemoRenderWidth };

const NAVIGATION_TIMEOUT_MS = 20_000;
const RENDER_TIMEOUT_MS = 45_000;

export type DemoRenderBackend = "browserless" | "sandbox" | "local";

export interface DemoRenderOutcome {
  view?: DemoRenderView;
  /** Why there is no screenshot (the tool then runs the browser-free check). */
  unavailable?: string;
  /** Which backend produced the screenshot. */
  backend?: DemoRenderBackend;
  viewport: { width: number; height: number };
}

interface RenderContext {
  url: string;
  width: number;
  height: number;
  fullPage: boolean;
  maxHeight: number;
  timeoutMs: number;
}

/**
 * One program on a Browserless service. Theme screenshots run their own
 * program through the same service (lib/domain/publishing/themes/server).
 */
export async function runOnBrowserless<T>(code: string, context: object, timeoutMs = RENDER_TIMEOUT_MS): Promise<T> {
  const base = (process.env.DEMO_RENDER_URL as string).replace(/\/+$/, "");
  const query = new URLSearchParams({ timeout: String(timeoutMs) });
  if (process.env.DEMO_RENDER_TOKEN) query.set("token", process.env.DEMO_RENDER_TOKEN);
  const response = await fetch(`${base}/function?${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, context }),
    signal: AbortSignal.timeout(timeoutMs + 5_000),
  });
  if (!response.ok) throw new Error(`the render service answered ${response.status}`);
  return (await response.json()) as T;
}

/** Dev only: the same Playwright program the sandbox runs, with the repo's @playwright/test. */
export function runLocalPlaywright<T>(code: string, context: object, timeoutMs = RENDER_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      cwd: process.cwd(),
      env: { ...process.env, DEMO_RENDER_CONTEXT: JSON.stringify(context) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(err.split("\n").find((line) => line.trim()) ?? `local renderer exited ${code}`));
      try {
        resolve(JSON.parse(out) as T);
      } catch {
        reject(new Error("the local renderer returned no result"));
      }
    });
  });
}

function reasonOf(error: unknown): string {
  return redactDraftText(error instanceof Error ? error.message : "unknown error").slice(0, 200);
}

export async function renderDemoDraft(
  demo: DemoRecord,
  userId: string,
  options: { path?: string; width?: DemoRenderWidth; fullPage?: boolean },
): Promise<DemoRenderOutcome> {
  const viewport = DEMO_RENDER_VIEWPORTS[options.width ?? "desktop"];
  if (!getDemoOrigin()) return { viewport, unavailable: "Live Demos aren't configured on this server (LIVE_DEMOS_ORIGIN)" };

  const { url: draftBase } = await mintDraftPreview(demo, userId);
  const relative = (options.path ?? "").replace(/^\/+/, "");
  const context: RenderContext = {
    url: new URL(relative, `${draftBase}/`).toString(),
    width: viewport.width,
    height: viewport.height,
    fullPage: Boolean(options.fullPage),
    maxHeight: MAX_CAPTURE_HEIGHT,
    timeoutMs: NAVIGATION_TIMEOUT_MS,
  };

  // Each backend either returns a view or says why it couldn't.
  const why: string[] = [];
  const attempt = async (backend: DemoRenderBackend, render: () => Promise<RawDemoRender>): Promise<DemoRenderOutcome | null> => {
    try {
      const view = finishRender(await render());
      if (view) return { viewport, view, backend };
      why.push(`${backend}: returned no screenshot`);
    } catch (error) {
      why.push(`${backend}: ${reasonOf(error)}`);
    }
    return null;
  };

  if (process.env.DEMO_RENDER_URL) {
    const done = await attempt("browserless", () => runOnBrowserless<RawDemoRender>(BROWSERLESS_RENDER_CODE, context));
    if (done) return done;
  }
  const sandbox = await sandboxRenderAvailability();
  if (sandbox.ok) {
    const done = await attempt("sandbox", () => renderInSandbox(context, { userId, demoId: demo.contentId }));
    if (done) return done;
  } else {
    why.push(`sandbox: ${sandbox.reason}`);
  }
  if (process.env.NODE_ENV !== "production") {
    const done = await attempt("local", () => runLocalPlaywright<RawDemoRender>(PLAYWRIGHT_RENDER_CODE, context));
    if (done) return done;
  }
  return {
    viewport,
    unavailable: why.length ? why.join("; ") : "no render service is set up on this server (DEMO_RENDER_URL)",
  };
}
