import "server-only";

/**
 * garden_demo_render — the AI's "see" step (LIVE-DEMOS-PLAN §14.3), for AIs
 * with no browser of their own (phone, claude.ai, Claude Desktop chats).
 *
 * DG ships NO browser library: a headless browser is its own program, and
 * packaging one into the app made Vercel's build run out of memory. Backends:
 *  - `DEMO_RENDER_URL` (+ `DEMO_RENDER_TOKEN`) → a Browserless service over
 *    HTTP (`POST /function`), e.g. a container on the owner's home server.
 *  - outside production, no URL → `scripts/demo-render-local.mjs` as a child
 *    process, using the Playwright Chromium the visual tests install.
 *  - otherwise → unavailable; the tool falls back to the browser-free check.
 * Next sprint: a Vercel Sandbox backend behind an admin setting, default off.
 *
 * Every backend returns the same RawDemoRender; `finishRender` (lib) redacts
 * the draft address before anything reaches the AI.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import {
  BROWSERLESS_RENDER_CODE,
  DEMO_RENDER_VIEWPORTS,
  MAX_CAPTURE_HEIGHT,
  finishRender,
  type DemoRenderView,
  type DemoRenderWidth,
  type RawDemoRender,
} from "../lib/render-result";
import { getDemoOrigin } from "./config";
import { mintDraftPreview, type DemoRecord } from "./service";

export type { DemoRenderWidth };

const NAVIGATION_TIMEOUT_MS = 20_000;
const RENDER_TIMEOUT_MS = 45_000;

export type DemoRenderBackend = "browserless" | "local" | "none";

export function demoRenderBackend(): DemoRenderBackend {
  if (process.env.DEMO_RENDER_URL) return "browserless";
  if (process.env.NODE_ENV !== "production") return "local";
  return "none";
}

export interface DemoRenderOutcome {
  view?: DemoRenderView;
  /** Why there is no screenshot (the tool then runs the browser-free check). */
  unavailable?: string;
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

async function viaBrowserless(context: RenderContext): Promise<RawDemoRender> {
  const base = (process.env.DEMO_RENDER_URL as string).replace(/\/+$/, "");
  const query = new URLSearchParams({ timeout: String(RENDER_TIMEOUT_MS) });
  if (process.env.DEMO_RENDER_TOKEN) query.set("token", process.env.DEMO_RENDER_TOKEN);
  const response = await fetch(`${base}/function?${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: BROWSERLESS_RENDER_CODE, context }),
    signal: AbortSignal.timeout(RENDER_TIMEOUT_MS + 5_000),
  });
  if (!response.ok) throw new Error(`the render service answered ${response.status}`);
  return (await response.json()) as RawDemoRender;
}

function viaLocalScript(context: RenderContext): Promise<RawDemoRender> {
  return new Promise((resolve, reject) => {
    const script = path.join(process.cwd(), "scripts", "demo-render-local.mjs");
    const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), RENDER_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(err.split("\n").find((line) => line.trim()) ?? `local renderer exited ${code}`));
      try {
        resolve(JSON.parse(out) as RawDemoRender);
      } catch {
        reject(new Error("the local renderer returned no result"));
      }
    });
    child.stdin.end(JSON.stringify(context));
  });
}

export async function renderDemoDraft(
  demo: DemoRecord,
  userId: string,
  options: { path?: string; width?: DemoRenderWidth; fullPage?: boolean },
): Promise<DemoRenderOutcome> {
  const viewport = DEMO_RENDER_VIEWPORTS[options.width ?? "desktop"];
  const backend = demoRenderBackend();
  if (backend === "none") {
    return { viewport, unavailable: "no render service is set up on this server (DEMO_RENDER_URL)" };
  }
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
  try {
    const raw = backend === "browserless" ? await viaBrowserless(context) : await viaLocalScript(context);
    const view = finishRender(raw);
    return view ? { viewport, view } : { viewport, unavailable: "the render service returned no screenshot" };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    return { viewport, unavailable: `the render service couldn't be reached or failed (${reason.slice(0, 160)})` };
  }
}
