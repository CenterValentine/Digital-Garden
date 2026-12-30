/**
 * Color census — records the text color and effective background of every
 * visible piece of text, per state, in the `light` and `dark` projects.
 *
 * This spec only RECORDS (one part file per state, under
 * test-results/census/parts/<mode>/). scripts/census-diff.ts merges the parts
 * and judges them against tests/e2e/census/baseline/. See THEMES-PLAN.md →
 * "Regression process: the color census".
 *
 * Runs only with CENSUS=1 and a fixture (`pnpm census` does both), so a plain
 * `pnpm test:e2e` skips it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";
import { DEFAULT_PALETTE_ID } from "@/lib/design/palettes";
import { collectTextColors, PIXEL_RESOLVABLE, type RawEntry } from "./collect";
import { shardedStates } from "./states";
import {
  CENSUS_OUTPUT_DIR,
  CENSUS_SESSION_FILE,
  censusPalette,
  censusUserKey,
  measure,
  statusOf,
  type CensusEntry,
  type CensusFixture,
  type CensusState,
} from "./shared";

// "" = the app's default look (what the baseline records); anything else is an audit.
const palette = censusPalette();
const enabled = process.env.CENSUS === "1" && existsSync(CENSUS_SESSION_FILE);
const fixture: CensusFixture | null = enabled
  ? (JSON.parse(readFileSync(CENSUS_SESSION_FILE, "utf8")) as CensusFixture)
  : null;

// Transitions and animations would let us sample a color mid-fade.
// nextjs-portal is the dev server's own overlay (the corner badge that spins
// while a route compiles, error toasts). It is not the app, and it animates in
// a shadow root the rule above can't reach, so a light page sampled as
// #333333 in one run and #fcfcfc in the next.
const FREEZE_MOTION = `*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}nextjs-portal{display:none!important}`;

const EDITOR_SELECTOR = ".ProseMirror";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

// Every glyph transparent: what's left in a screenshot is the background. Dev-only
// chrome (branch banner, PR pill) is hidden too: the entries already skip it, and a
// fixed pill over a text box would otherwise read as that text's ground.
const HIDE_TEXT = `*,*::before,*::after,*::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}[data-dev-chrome]{visibility:hidden!important}`;

/**
 * Glass, gradients and translucent overlays: computed styles can't say what
 * is behind the text, so read the pixels. One screenshot per state with all
 * text hidden; the page itself decodes it (no PNG dependency) and, for each
 * text box, takes the background pixel at the 5th percentile of contrast:
 * the worst part of the background, minus stray pixels.
 */
async function samplePass(page: Page, todo: RawEntry[]): Promise<void> {
  const style = await page.addStyleTag({ content: HIDE_TEXT });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const png = await page.screenshot({ scale: "css", animations: "disabled", caret: "hide" });
  await style.evaluate((el) => (el as Element).remove());

  const results = await page.evaluate(
    async ({ b64, samples }) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const cv = new OffscreenCanvas(bmp.width, bmp.height);
      const cx = cv.getContext("2d", { willReadFrequently: true })!;
      cx.drawImage(bmp, 0, 0);
      const lin = (v: number) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const lum = (p: number[]) => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
      return samples.map(({ rect, fg }) => {
        const x = Math.floor(rect[0]), y = Math.floor(rect[1]);
        const w = Math.max(1, Math.min(bmp.width - x, Math.ceil(rect[2])));
        const h = Math.max(1, Math.min(bmp.height - y, Math.ceil(rect[3])));
        const data = cx.getImageData(x, y, w, h).data;
        // Cap the work on big paragraphs: ~4k pixels on an even grid.
        const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4096)));
        const pool: { ratio: number; bg: number[]; fg: number[] }[] = [];
        for (let j = 0; j < h; j += step) {
          for (let i = 0; i < w; i += step) {
            const o = (j * w + i) * 4;
            const bg = [data[o], data[o + 1], data[o + 2]];
            const a = fg[3];
            const f = [0, 1, 2].map((k) => Math.round(fg[k] * a + bg[k] * (1 - a)));
            const l1 = lum(f), l2 = lum(bg);
            pool.push({ ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), bg, fg: f });
          }
        }
        pool.sort((p, q) => p.ratio - q.ratio);
        const pick = pool[Math.floor((pool.length - 1) * 0.05)];
        return { bg: pick.bg, fg: pick.fg };
      });
    },
    { b64: png.toString("base64"), samples: todo.map((r) => ({ rect: r.sample!.rect!, fg: r.sample!.fg })) },
  );

  todo.forEach((r, i) => {
    r.bg = results[i].bg as [number, number, number];
    r.fg = results[i].fg as [number, number, number];
    r.flags = [...r.flags.filter((f) => !PIXEL_RESOLVABLE.includes(f)), "sampled"].sort();
    delete r.sample;
  });
}

/**
 * Sample what is on screen, then scroll the next unseen entry into view and
 * sample again, until every eligible entry is measured or proves unreachable
 * (covered by something else at its own position). Long settings pages and the
 * design-system page keep most of their glass below the fold.
 */
async function sampleBackgrounds(page: Page, raws: RawEntry[]): Promise<void> {
  let pending = raws.map((r, index) => ({ r, index })).filter(({ r }) => r.sample);
  for (let pass = 0; pending.length && pass < 60; pass++) {
    const ready = pending.filter(({ r }) => r.sample!.rect);
    if (ready.length) await samplePass(page, ready.map(({ r }) => r));
    pending = pending.filter(({ r }) => r.sample);
    if (!pending.length) break;

    const first = pending[0].index;
    const rects = await page.evaluate(
      ({ first, indices }) => {
        const c = (window as unknown as { __census: import("./collect").CensusPageHandle }).__census;
        c.els[first].scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        return indices.map((i) => c.textBox(c.els[i], c.placeholder[i]));
      },
      { first, indices: pending.map((p) => p.index) },
    );
    pending.forEach((p, k) => (p.r.sample!.rect = rects[k]));
    // Still not reachable in view: something covers it. It stays unmeasurable.
    if (!pending[0].r.sample!.rect) {
      delete pending[0].r.sample;
      pending = pending.slice(1);
    }
  }
  for (const { r } of pending) delete r.sample;
}

const STATUS_RANK: Record<string, number> = { fail: 0, unmeasurable: 1, pass: 2, exempt: 3 };

/**
 * Of two entries that share a key (the same text in the same place), keep the
 * worse one, so the key means "worst case here" whatever order the DOM mounts
 * in. Ties break on the values themselves, never on arrival order.
 */
function worseEntry(a: CensusEntry, b: CensusEntry): CensusEntry {
  const ra = STATUS_RANK[statusOf(a)];
  const rb = STATUS_RANK[statusOf(b)];
  if (ra !== rb) return ra < rb ? a : b;
  if (a.ratio !== b.ratio) return a.ratio < b.ratio ? a : b;
  return JSON.stringify(a) <= JSON.stringify(b) ? a : b;
}

/**
 * Wait until the DOM has stopped changing for `quietMs`. Banners, titles and
 * whole shells arrive after fetches resolve; "same text three times in a row"
 * can't see them coming, a quiet window can. Capped, so a page that never
 * stops changing (a ticking clock) still gets measured.
 */
async function waitForQuiet(page: Page, quietMs = 5000, capMs = 15_000): Promise<void> {
  await page.evaluate(
    ({ quietMs: q, capMs: c }) =>
      new Promise<void>((resolve) => {
        let timer = setTimeout(done, q);
        const cap = setTimeout(done, c);
        const obs = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, q);
        });
        obs.observe(document.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["class"],
        });
        function done() {
          obs.disconnect();
          clearTimeout(timer);
          clearTimeout(cap);
          resolve();
        }
      }),
    { quietMs, capMs },
  );
}

/**
 * Text that means "the page isn't finished": loading placeholders and busy
 * regions. Matched at the start of a line so ordinary prose isn't caught.
 */
const LOADING_TEXT = /^\s*(loading|checking whether|collaboration bootstrap|connecting|syncing)\b/im;

/**
 * Collect once the page has finished loading: no loading text or busy region,
 * at least one text entry, and the same entries across three samples in a row.
 * A slower machine (CI) hits the loading window far more often than a fast
 * one, and a capture of a half-loaded page is worse than a failed capture
 * because a baseline would then record the shell as the truth.
 */
async function stableSample(
  page: Page,
  opts: { expectEmpty?: boolean; staysBusy?: boolean } = {},
): Promise<RawEntry[]> {
  await waitForQuiet(page);
  const deadline = Date.now() + 90_000;
  let agree = 0;
  let prev = "";
  let pending = "";
  while (Date.now() < deadline) {
    const busy = await page.evaluate(
      ({ src, skipBusy }) => {
        const hit = document.body.innerText.match(new RegExp(src, "im"));
        if (hit) return hit[0].trim().slice(0, 60);
        return !skipBusy && document.querySelector('[aria-busy="true"]') ? "[aria-busy]" : "";
      },
      { src: LOADING_TEXT.source, skipBusy: !!opts.staysBusy },
    );
    const next = JSON.stringify(await page.evaluate(collectTextColors));
    const empty = next === "[]" && !opts.expectEmpty;
    if (busy || empty) {
      pending = busy || "no text on the page yet";
      agree = 0;
    } else if (next === prev) {
      agree += 1;
      if (agree >= 2) return JSON.parse(next) as RawEntry[];
    } else {
      agree = 0;
    }
    prev = next;
    await page.waitForTimeout(700);
  }
  throw new Error(`page never finished loading (still waiting on: ${pending || "text kept changing"})`);
}

test.describe("color census", () => {
  test.skip(!enabled, "Run with `pnpm census` (needs CENSUS=1 and the census fixture).");
  // States are independent; parallel workers keep the run short.
  // The runner pre-compiles every page, but a dev server can still recompile
  // (a lazily loaded chunk, a hot reload). Allow for it: goto alone may take 90 s.
  test.describe.configure({ mode: "parallel", timeout: 420_000 });

  for (const def of shardedStates()) {
    test(def.name, async ({ browser, baseURL }, testInfo) => {
      const mode = testInfo.project.name === "dark" ? "dark" : "light";
      const context = await browser.newContext({
        colorScheme: mode,
        reducedMotion: "reduce",
        viewport: { width: 1440, height: 900 },
      });
      // Each signed-in state has its own user (see census-fixture.ts); signed-out
      // states only need some ids to build their path.
      const session = fixture!.users[def.anon ? "warm-up" : censusUserKey(mode, def.name)];
      if (!session) throw new Error(`no fixture user for ${mode}:${def.name}; rerun pnpm census`);
      if (!def.anon) {
        await context.addCookies([
          { name: "session_token", value: session.token, url: baseURL ?? "http://localhost:3015" },
        ]);
      }
      if (palette && !def.anon) {
        // A signed-in page loads the user's SAVED settings, whose default `ui.palette`
        // would overwrite a browser-only seed. Save the look the way a real user's
        // choice is saved: through the settings API, keeping the rest of `ui` as it is.
        const origin = baseURL ?? "http://localhost:3015";
        const got = await context.request.get(`${origin}/api/user/settings`);
        const current = ((await got.json()) as { data?: { ui?: Record<string, unknown> } }).data ?? {};
        const saved = await context.request.patch(`${origin}/api/user/settings`, {
          data: { ui: { ...(current.ui ?? {}), palette } },
        });
        if (!saved.ok()) throw new Error(`saving ui.palette failed: HTTP ${saved.status()}`);
      }
      await context.addInitScript(
        ({ theme, css, palette }) => {
          try {
            // The "no model configured" banner (ContextAiPanel / AiContextBanner)
            // is shown by whichever of TWO dev-mode status requests (React
            // StrictMode runs the effect twice) resolves first and hidden by
            // the second ("already shown this session"), so it exists only in
            // the gap between them. Mark it shown so it never appears: it is
            // NOT covered by the census (a production build would show it once).
            sessionStorage.setItem("dg:studio-ai-context-banner-shown", "1");
          } catch {
            /* storage blocked */
          }
          try {
            const raw = localStorage.getItem("notes:settings");
            const s = raw ? JSON.parse(raw) : { state: {}, version: 1 };
            s.state = s.state ?? {};
            s.state.ui = { ...(s.state.ui ?? {}), theme, ...(palette ? { palette } : {}) };
            localStorage.setItem("notes:settings", JSON.stringify(s));
          } catch {
            /* storage blocked: the theme falls back to colorScheme */
          }
          const freeze = () => {
            const st = document.createElement("style");
            st.setAttribute("data-census", "freeze-motion");
            st.textContent = css;
            document.head.appendChild(st);
          };
          if (document.head) freeze();
          else document.addEventListener("DOMContentLoaded", freeze, { once: true });
        },
        { theme: mode, css: FREEZE_MOTION, palette },
      );

      const page = await context.newPage();
      const record: CensusState = { axe: {}, entries: {} };
      const capture = async () => {
        // fromApp: arrive the way an in-app navigation does (same-origin
        // referrer), not as an opened link, which hides the left pane
        // (lib/domain/content/url-arrival.ts).
        const res = await page.goto(def.path(session), {
          waitUntil: "domcontentloaded",
          timeout: 90_000,
          ...(def.fromApp ? { referer: `${baseURL}/content` } : {}),
        });
        if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()} for ${def.path(session)}`);
        await page.locator(def.ready ?? "body").first().waitFor({ timeout: 60_000 });
        // The IDE keeps sockets open, so networkidle may never arrive; cap it.
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
        await page.evaluate(() => document.fonts.ready);
        // IDE note views show the note title (and, when live sync isn't up, a
        // collaboration notice) only once the collaboration bootstrap resolves.
        // On a Mac it connects at once; the CI runner's browser has not been
        // seen to connect, so the app falls back to saved content after
        // BOOTSTRAP_LOCAL_FALLBACK_MS (25s, lib/domain/collaboration/runtime.ts).
        // A capture before that moment and one after it differ, so wait for the
        // settled state: the title on screen. Required: a capture without it is
        // a capture of a note that never finished loading.
        if (def.route.startsWith("(authenticated)/content") && (await page.locator(EDITOR_SELECTOR).count()) > 0) {
          await page
            .getByText("Census Fixture", { exact: true })
            .first()
            .waitFor({ state: "visible", timeout: 75_000 });
        }
        if (def.settle) await page.locator(def.settle).first().waitFor({ state: "visible", timeout: 45_000 });
        if (def.act) await def.act(page);

        const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
        expect(isDark, "theme seeding failed: html.dark does not match the project").toBe(mode === "dark");
        if (palette) {
          // The default look carries no attribute; any other look sets it. Without this
          // check a page that quietly stayed on Classic would read as "no failures".
          const got = await page.evaluate(() => document.documentElement.getAttribute("data-palette"));
          expect(got, `palette seeding failed: html[data-palette] is not the requested look (${palette})`).toBe(
            palette === DEFAULT_PALETTE_ID ? null : palette,
          );
        }

        const raws = await stableSample(page, { expectEmpty: def.expectEmpty, staysBusy: !!def.staysBusy });
        await sampleBackgrounds(page, raws);
        for (const raw of raws) {
          const m = measure(raw);
          const prev = record.entries[raw.key];
          record.entries[raw.key] = prev ? worseEntry(prev, m) : m;
        }

        if (process.env.CENSUS_SHOTS) {
          // An audit is read by people: keep a picture of the state next to its numbers.
          mkdirSync(process.env.CENSUS_SHOTS, { recursive: true });
          const shot = `${palette || DEFAULT_PALETTE_ID}-${mode}-${encodeURIComponent(def.name)}.png`;
          await page.screenshot({ path: join(process.env.CENSUS_SHOTS, shot), scale: "css", animations: "disabled", caret: "hide" });
        }

        // The entries already skip [data-dev-chrome] (collect.ts): the dev worktree
        // banner and PR-checklist pill exist only under `next dev`, never ship, and
        // come and go with `gh`/network state, so axe must not count them either.
        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).exclude("[data-dev-chrome]").analyze();
        for (const v of axe.violations) record.axe[v.id] = v.nodes.length;
        if (process.env.CENSUS_AXE_DEBUG) {
          // Debugging aid: which nodes axe flagged (a count that wobbles between runs has a borderline node).
          for (const v of axe.violations.filter((x) => x.id === "color-contrast")) {
            for (const n of v.nodes) {
              const d = (n.any[0]?.data ?? {}) as { fgColor?: string; bgColor?: string; contrastRatio?: number; expectedContrastRatio?: string };
              process.stdout.write(`AXE ${mode} ${def.name} ${n.target.join(" ")} ${d.fgColor} on ${d.bgColor} ${d.contrastRatio} (needs ${d.expectedContrastRatio})\n`);
            }
          }
        }
      };
      try {
        // One fresh retry: a slow machine can miss the editor's 60s window on a
        // single state while its twin passes. A second failure is a real failure.
        try {
          await capture();
        } catch {
          record.entries = {};
          record.axe = {};
          await capture();
        }
      } catch (err) {
        record.error = (err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 300);
      } finally {
        const dir = join(CENSUS_OUTPUT_DIR, "parts", mode);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${encodeURIComponent(def.name)}.json`), JSON.stringify({ name: def.name, ...record }));
        // Playwright may already have closed it (test timeout); the part file is written either way.
        await context.close().catch(() => {});
      }
      // A failed capture is judged by census-diff (it fails the run there),
      // so the rest of the states still get recorded.
    });
  }
});
