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
import { collectTextColors, type RawEntry } from "./collect";
import { CENSUS_STATES } from "./states";
import {
  CENSUS_OUTPUT_DIR,
  CENSUS_SESSION_FILE,
  measure,
  type CensusSession,
  type CensusState,
} from "./shared";

const enabled = process.env.CENSUS === "1" && existsSync(CENSUS_SESSION_FILE);
const session: CensusSession | null = enabled
  ? (JSON.parse(readFileSync(CENSUS_SESSION_FILE, "utf8")) as CensusSession)
  : null;

// Transitions and animations would let us sample a color mid-fade.
const FREEZE_MOTION = `*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}`;

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Collect until two consecutive samples agree, so a late repaint can't sneak in. */
async function stableSample(page: Page): Promise<RawEntry[]> {
  let prev = JSON.stringify(await page.evaluate(collectTextColors));
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(400);
    const next = JSON.stringify(await page.evaluate(collectTextColors));
    if (next === prev) return JSON.parse(next) as RawEntry[];
    prev = next;
  }
  throw new Error("page never settled: text colors kept changing across 8 samples");
}

test.describe("color census", () => {
  test.skip(!enabled, "Run with `pnpm census` (needs CENSUS=1 and the census fixture).");
  // States are independent; parallel workers keep the run short.
  // The runner pre-compiles every page, but a dev server can still recompile
  // (a lazily loaded chunk, a hot reload). Allow for it: goto alone may take 90 s.
  test.describe.configure({ mode: "parallel", timeout: 240_000 });

  for (const def of CENSUS_STATES) {
    test(def.name, async ({ browser, baseURL }, testInfo) => {
      const mode = testInfo.project.name === "dark" ? "dark" : "light";
      const context = await browser.newContext({
        colorScheme: mode,
        reducedMotion: "reduce",
        viewport: { width: 1440, height: 900 },
      });
      if (!def.anon && session) {
        await context.addCookies([
          { name: "session_token", value: session.token, url: baseURL ?? "http://localhost:3015" },
        ]);
      }
      await context.addInitScript(
        ({ theme, css }) => {
          try {
            const raw = localStorage.getItem("notes:settings");
            const s = raw ? JSON.parse(raw) : { state: {}, version: 1 };
            s.state = s.state ?? {};
            s.state.ui = { ...(s.state.ui ?? {}), theme };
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
        { theme: mode, css: FREEZE_MOTION },
      );

      const page = await context.newPage();
      const record: CensusState = { axe: {}, entries: {} };
      try {
        const res = await page.goto(def.path(session!), { waitUntil: "domcontentloaded", timeout: 90_000 });
        if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()} for ${def.path(session!)}`);
        await page.locator(def.ready ?? "body").first().waitFor({ timeout: 60_000 });
        // The IDE keeps sockets open, so networkidle may never arrive; cap it.
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
        await page.evaluate(() => document.fonts.ready);
        if (def.act) await def.act(page);

        const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
        expect(isDark, "theme seeding failed: html.dark does not match the project").toBe(mode === "dark");

        for (const raw of await stableSample(page)) record.entries[raw.key] = measure(raw);

        const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
        for (const v of axe.violations) record.axe[v.id] = v.nodes.length;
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
