import "server-only";

/**
 * Screenshots of a draft theme, so an AI can see it before publishing
 * (PUBLISHED-THEMES-PLAN §8). Many pages in ONE browser session, through the
 * same services Live Demos renders with: the home-server browser, then Vercel
 * Sandbox when switched on, then Playwright outside production.
 */
import { runLocalPlaywright, runOnBrowserless } from "@/extensions/live-demos/server/render";
import { runInRenderSandbox, sandboxRenderAvailability } from "@/extensions/live-demos/server/sandbox-render";
import { redactPreviewTokens } from "../preview-path";

export interface Shot {
  url: string;
  width: number;
  height: number;
  scheme: "light" | "dark";
  /** The whole page (up to MAX_PAGE_HEIGHT), not one screen. */
  fullPage?: boolean;
}

export interface ShotResult {
  /** One JPEG per shot, in order. */
  images?: Buffer[];
  /** Things that went wrong on the pages themselves. */
  errors: string[];
  /** Why there are no screenshots. */
  unavailable?: string;
}

const MAX_PAGE_HEIGHT = 4000;
const RUN_TIMEOUT_MS = 100_000;
const NAVIGATION_TIMEOUT_MS = 20_000;
/** Pages open at once. */
const AT_ONCE = 3;

interface Raw {
  images: string[];
  errors: string[];
}

/** The same steps for both browser libraries; only setting up a page differs. */
const program = (head: string, open: string, tail: string) => `${head}
  const images = [];
  const errors = [];
  const note = (message) => { if (errors.length < 20 && !errors.includes(message)) errors.push(message); };
  const shoot = async (shot, index) => {
    ${open}
    try {
      page.on("pageerror", (e) => note("error: " + (e && e.message ? e.message : String(e))));
      page.on("console", (m) => {
        const type = typeof m.type === "function" ? m.type() : m.type;
        const from = (m.location && m.location().url) || "";
        // The app asks for the visitor's settings on every page; signed out, that's a 401 by design.
        if (type === "error" && !from.includes("/api/user/settings")) note("console: " + m.text());
      });
      try {
        const response = await page.goto(shot.url, { waitUntil: "load", timeout: context.timeoutMs });
        if (response && response.status() >= 400) note("HTTP " + response.status() + " on a previewed page");
      } catch {
        note("a page didn't finish loading; its screenshot shows it as it was");
      }
      await new Promise((r) => setTimeout(r, 900));
      let height = shot.height;
      if (shot.fullPage) {
        const full = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => shot.height);
        height = Math.max(shot.height, Math.min(context.maxHeight, full));
      }
      const image = await page.screenshot({ type: "jpeg", quality: 75, fullPage: Boolean(shot.fullPage), clip: { x: 0, y: 0, width: shot.width, height } });
      images[index] = Buffer.from(image).toString("base64");
    } finally {
      await page.close().catch(() => {});
    }
  };
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(context.atOnce, context.shots.length) }, async () => {
    while (next < context.shots.length) {
      const index = next++;
      await shoot(context.shots[index], index);
    }
  }));
${tail}`;

/** Reduced motion, so entrances have finished and every still is the same. */
const PLAYWRIGHT_SHOTS = program(
  `import { chromium } from "@playwright/test";
const context = JSON.parse(process.env.DEMO_RENDER_CONTEXT);
const browser = await chromium.launch({ headless: true, executablePath: process.env.DEMO_RENDER_CHROME || undefined });
try {`,
  `const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height }, deviceScaleFactor: 1, colorScheme: shot.scheme, reducedMotion: "reduce" });`,
  `  process.stdout.write(JSON.stringify({ images, errors }));
} finally {
  await browser.close();
}`,
);

const BROWSERLESS_SHOTS = program(
  `export default async function ({ page: first, context }) {
  const browser = first.browser();`,
  `const page = await browser.newPage();
    await page.setViewport({ width: shot.width, height: shot.height, deviceScaleFactor: 1 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: shot.scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);`,
  `  return { images, errors };
}`,
);

const reason = (error: unknown) =>
  redactPreviewTokens(error instanceof Error ? error.message : "unknown error").slice(0, 200);

export async function takeShots(shots: Shot[], userId: string): Promise<ShotResult> {
  const context = { shots, maxHeight: MAX_PAGE_HEIGHT, timeoutMs: NAVIGATION_TIMEOUT_MS, atOnce: AT_ONCE };
  const why: string[] = [];
  const attempt = async (backend: string, run: () => Promise<Raw>): Promise<ShotResult | null> => {
    try {
      const raw = await run();
      if (shots.every((_, i) => raw.images?.[i])) {
        return {
          images: raw.images.map((image) => Buffer.from(image, "base64")),
          errors: (raw.errors ?? []).map((e) => redactPreviewTokens(String(e)).slice(0, 300)),
        };
      }
      why.push(`${backend}: some screenshots didn't come back`);
    } catch (error) {
      why.push(`${backend}: ${reason(error)}`);
    }
    return null;
  };

  if (process.env.DEMO_RENDER_URL) {
    const done = await attempt("browser service", () => runOnBrowserless<Raw>(BROWSERLESS_SHOTS, context, RUN_TIMEOUT_MS));
    if (done) return done;
  }
  const sandbox = await sandboxRenderAvailability();
  if (sandbox.ok) {
    const done = await attempt("sandbox", () => runInRenderSandbox<Raw>(PLAYWRIGHT_SHOTS, context, { userId }));
    if (done) return done;
  } else {
    why.push(`sandbox: ${sandbox.reason}`);
  }
  if (process.env.NODE_ENV !== "production") {
    const done = await attempt("local", () => runLocalPlaywright<Raw>(PLAYWRIGHT_SHOTS, context, RUN_TIMEOUT_MS));
    if (done) return done;
  }
  return { errors: [], unavailable: why.join("; ") || "no screenshot service is set up on this server" };
}
