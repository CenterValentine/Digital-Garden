/**
 * Left-panel arrival gate.
 *
 * Content opened from a URL starts with the left pane closed (the icon rail).
 * That is a SESSION default projected over the user's saved preference — never
 * a write to it — and "is the pane open?" has exactly one reader. Two layers:
 *
 *   1. The logic: what counts as "opened from a URL" (navigation type + a
 *      content-bearing query), and how preference / arrival / settled / mobile
 *      combine into what is drawn.
 *   2. The seams: tsc cannot see that a surface read the *stored* mode instead
 *      of the projected one, or that a mobile effect rewrote the persisted
 *      desktop preference. Both are source-scanned.
 *
 * Run: pnpm left-panel:arrival:check
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  classifyUrlArrival,
  isSameOriginReferrer,
  urlCarriesContent,
} from "@/lib/domain/content/url-arrival";
import { resolveLeftPanelMode } from "@/lib/domain/content/left-panel-mode";

let failures = 0;
function check(label: string, condition: boolean, detail?: string) {
  if (!condition) {
    failures += 1;
    console.error(`  FAIL  ${label}${detail ? ` — got: ${detail}` : ""}`);
  }
}

// --- 1a. What counts as a URL arrival --------------------------------------
check("?content= carries content", urlCarriesContent("?content=abc"));
check("?tabs= carries content", urlCarriesContent("?tabs=a,b"));
check("pane-scoped tabs carry content", urlCarriesContent("?tabs_bottom_right=a"));
check("workspace alone opens nothing", !urlCarriesContent("?workspace=w1"));
check("layout/pane alone open nothing", !urlCarriesContent("?layout=quad&pane=top-left"));
check("empty query", !urlCarriesContent(""));
check("empty content param", !urlCarriesContent("?content="));
check("a temp- placeholder id is not content", !urlCarriesContent("?content=temp-1"));
check("temp- mixed with a real id still counts", urlCarriesContent("?tabs=temp-1,real"));

check("typed/clicked link with content = arrival", classifyUrlArrival("navigate", "?content=abc"));
check("prerendered link with content = arrival", classifyUrlArrival("prerender", "?content=abc"));
check("RELOAD of the app's own URL is not an arrival", !classifyUrlArrival("reload", "?content=abc"));
check("back/forward is not an arrival", !classifyUrlArrival("back_forward", "?content=abc"));
check("cold /content (no content) is not an arrival", !classifyUrlArrival("navigate", ""));
check("unknown navigation type is not an arrival", !classifyUrlArrival(null, "?content=abc"));
check("undefined navigation type is not an arrival", !classifyUrlArrival(undefined, "?content=abc"));

// A load the app started itself (same-origin referrer) is the app restoring
// state, not a link: /desktop/today's location.replace, a location.href
// assignment, a same-site link. Probed in real Chromium (referrer-probe).
const ORIGIN = "https://app.example.com";
check("same-origin referrer is recognised", isSameOriginReferrer(`${ORIGIN}/content?x=1`, ORIGIN));
check("a foreign referrer is not same-origin", !isSameOriginReferrer("https://mail.example.org/inbox", ORIGIN));
check("a look-alike host is not same-origin", !isSameOriginReferrer("https://app.example.com.evil.test/", ORIGIN));
check("a different port is not same-origin", !isSameOriginReferrer("https://app.example.com:8443/", ORIGIN));
check("a different scheme is not same-origin", !isSameOriginReferrer("http://app.example.com/", ORIGIN));
check("an empty referrer (typed URL, Electron loadURL) is not same-origin", !isSameOriginReferrer("", ORIGIN));
check("a missing referrer is not same-origin", !isSameOriginReferrer(undefined, ORIGIN));
check("an unparseable referrer is treated as foreign", !isSameOriginReferrer("not a url", ORIGIN));
check("no known origin never matches", !isSameOriginReferrer(`${ORIGIN}/`, ""));
check(
  "typed URL (no referrer) is an arrival",
  classifyUrlArrival("navigate", "?content=abc", "", ORIGIN),
);
check(
  "desktop deep link (loadURL, no referrer) is an arrival",
  classifyUrlArrival("navigate", "?content=abc", undefined, ORIGIN),
);
check(
  "a link from another site is an arrival",
  classifyUrlArrival("navigate", "?content=abc", "https://mail.example.org/", ORIGIN),
);
check(
  "the app redirecting to itself (same-origin referrer) is NOT an arrival",
  !classifyUrlArrival("navigate", "?content=abc", `${ORIGIN}/desktop/today`, ORIGIN),
);
check(
  "same-origin referrer excludes a prerender too",
  !classifyUrlArrival("prerender", "?content=abc", `${ORIGIN}/`, ORIGIN),
);

// --- 1b. What is drawn -----------------------------------------------------
const draw = (
  mode: "full" | "hidden",
  over: Partial<{ settled: boolean; urlArrival: boolean; mobileLayout: boolean }> = {},
) =>
  resolveLeftPanelMode({
    mode,
    settled: false,
    urlArrival: false,
    mobileLayout: false,
    ...over,
  });

check("no arrival: the saved preference stands (full)", draw("full") === "full");
check("no arrival: the saved preference stands (hidden)", draw("hidden") === "hidden");
check("arrival closes a pane saved as full", draw("full", { urlArrival: true }) === "hidden");
check("arrival keeps a pane saved as hidden closed", draw("hidden", { urlArrival: true }) === "hidden");
check(
  "once the user acts, arrival no longer closes it",
  draw("full", { urlArrival: true, settled: true }) === "full",
);
check(
  "a user who closed it after arriving stays closed",
  draw("hidden", { urlArrival: true, settled: true }) === "hidden",
);
check("mobile drawer is always full", draw("hidden", { mobileLayout: true }) === "full");
check(
  "mobile ignores arrival too (a drawer has no rail)",
  draw("full", { urlArrival: true, mobileLayout: true }) === "full",
);

// --- 2. Source seams --------------------------------------------------------
const root = resolve(__dirname, "..");
const SKIP = new Set(["node_modules", ".next", "archive", ".claude", ".git", "docs", "scripts", "tests"]);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.endsWith(" 2")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sources(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

// Comments explain WHY a name is gone — they must not trip the scan for it.
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

const files = sources(root);
const text = new Map(files.map((f) => [relative(root, f), stripComments(readFileSync(f, "utf8"))]));

// The only files allowed to touch the STORED mode.
const STORED_MODE_OWNERS = new Set([
  "state/left-panel-collapse-store.ts",
  "lib/domain/content/use-left-panel-mode.ts",
]);

// A surface reading the stored mode shows the saved preference, not what is
// drawn — it would disagree with the pane the moment arrival/mobile applies.
const READS_STORED_MODE: RegExp[] = [
  /\{[^}]*\bmode\b[^}]*\}\s*=\s*useLeftPanelCollapseStore\(/,
  /useLeftPanelCollapseStore\(\s*\(?\s*\w+\s*\)?\s*=>\s*\w+\.mode\b/,
];
for (const [file, src] of text) {
  if (STORED_MODE_OWNERS.has(file)) continue;
  if (READS_STORED_MODE.some((re) => re.test(src))) {
    check(`${file} reads the stored left-panel mode — use useLeftPanelMode()`, false);
  }
}

// One question, one answer: the vestigial second flag must not come back.
for (const [file, src] of text) {
  if (file.startsWith("lib/features/settings/")) continue; // dead zod field, kept for stored-settings compat
  if (/\bleftSidebarVisible\b|\btoggleLeftSidebar\b/.test(src)) {
    check(`${file} reintroduces leftSidebarVisible/toggleLeftSidebar — use useLeftPanelMode()`, false);
  }
}

// The mobile layer must not write the persisted desktop preference: a narrow
// desktop window would overwrite what the user saved. (Projection, not a write.)
for (const file of [
  "components/content/mobile/MobileNotesLayout.tsx",
  "components/content/mobile/MobileBottomNav.tsx",
]) {
  const src = text.get(file);
  check(`${file} exists`, src !== undefined);
  if (src !== undefined) {
    check(
      `${file} must not touch the left-panel collapse store (mobile is projected, not written)`,
      !src.includes("left-panel-collapse-store"),
    );
  }
}

// Only the store may persist anything beyond the preference.
const store = text.get("state/left-panel-collapse-store.ts") ?? "";
check(
  "the store persists the preference only (settled must reset every page load)",
  /partialize:\s*\(state\)\s*=>\s*\(\{\s*mode:\s*state\.mode\s*\}\)/.test(store),
);
check(
  "both user-facing writers settle the arrival default",
  /setMode:\s*\(mode\)\s*=>\s*set\(\{\s*mode,\s*settled:\s*true\s*\}\)/.test(store) &&
    /settled:\s*true\s*\};/.test(store),
);

// The exclusion only works if the module-load read actually passes the referrer
// and origin, and the app never strips referrers for its own pages.
const arrivalSrc = text.get("lib/domain/content/url-arrival.ts") ?? "";
check(
  "the load-time read passes document.referrer and window.location.origin",
  /classifyUrlArrival\(\s*readNavigationType\(\)\s*,\s*window\.location\.search\s*,\s*document\.referrer\s*,\s*window\.location\.origin\s*,?\s*\)/.test(
    arrivalSrc,
  ),
);
for (const file of ["next.config.ts", "proxy.ts", "app/layout.tsx"]) {
  const src = text.get(file) ?? "";
  check(
    `${file} must not strip referrers app-wide (the same-origin exclusion would silently stop working)`,
    !/no-referrer|referrerPolicy|Referrer-Policy/i.test(src),
  );
}

if (failures > 0) {
  console.error(`\nleft-panel arrival gate: ${failures} failure(s)`);
  process.exit(1);
}
console.log("left-panel arrival gate: all checks passed");
