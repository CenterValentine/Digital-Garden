/**
 * Open-link gate (MCP-APPS-PLAN §1.1–§1.2, D1, D2, D15).
 *
 * The `/open/<uuid>` launcher is the one link the garden hands out for opening an
 * item. Properties no compiler sees:
 *
 *   1. THE ID IS A UUID, IN THE PATH. Lowercased; nothing else is accepted; never
 *      a query parameter (ChatGPT mobile strips queries from links it opens).
 *   2. THE LAUNCHER CAN'T BE AN OPEN REDIRECT. It reads no query string and
 *      navigates only to the two URLs it builds from the id.
 *   3. IT REVEALS NOTHING. The page's database read selects only `id`, and the
 *      route is not a protected prefix (handing off to the app needs no session).
 *   4. ONE SCHEME. `DESKTOP_URL_SCHEME` equals the desktop shell's `URL_SCHEME`.
 *   5. NO RELOAD WHEN THE PAGE IS LISTENING. The shell's router sends
 *      `native:open-content` when the page said ready and falls back to loading the
 *      workspace otherwise; the page says ready (and un-ready), opens through
 *      `requestOpenContent`, and is mounted in the workspace.
 *   6. THE ID SURVIVES SIGN-IN. A signed-out open of `/content?content=<id>`
 *      goes to `/sign-in?redirect=<path + query>`, the parameter the sign-in page
 *      reads, and every hop back runs ONE `safeRedirectPath`, which keeps the query
 *      and refuses anything that leaves the site (`//x`, `/\x`, tab tricks).
 *
 * Run: pnpm open-link:check  (OPEN_LINK_ROOT=<copy> to mutation-test)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DESKTOP_URL_SCHEME,
  desktopOpenLink,
  normalizeContentId,
  openLinkPath,
  openLinkUrl,
  workspacePathFor,
} from "@/lib/domain/content/open-link";
import { safeRedirectPath } from "@/lib/infrastructure/auth/safe-redirect";

const ROOT = process.env.OPEN_LINK_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const ID = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";

// ── 1. UUID only, lowercased, in the path ───────────────────────────────────
check(normalizeContentId(ID) === ID, "a UUID normalizes to itself");
check(normalizeContentId(ID.toUpperCase()) === ID, "an upper-case UUID is lowercased");
check(normalizeContentId(`  ${ID} `) === ID, "surrounding space is trimmed");
check(normalizeContentId(`${ID}x`) === null, "a UUID with a suffix is refused");
check(normalizeContentId(`../${ID}`) === null, "a path segment is refused");
check(normalizeContentId(`${ID}?next=https://evil.example`) === null, "a query is refused");
check(normalizeContentId("temp-123-abc") === null, "an optimistic temp id is refused");
check(normalizeContentId(42) === null && normalizeContentId(undefined) === null, "non-strings are refused");

check(openLinkPath(ID) === `/open/${ID}`, "the launcher path is /open/<uuid>");
check(throws(() => openLinkPath("not-an-id")), "openLinkPath throws on a non-UUID");
const url = new URL(openLinkUrl("https://garden.example/some/base/", ID.toUpperCase()));
check(url.origin === "https://garden.example", "openLinkUrl keeps the base origin");
check(url.pathname === `/open/${ID}` && url.search === "", "openLinkUrl puts the id in the path at the root, no query");

check(desktopOpenLink(ID) === `digitalgarden://open/${ID}`, "the desktop link is digitalgarden://open/<uuid>");
check(throws(() => desktopOpenLink("x")), "desktopOpenLink throws on a non-UUID");
check(workspacePathFor(ID) === `/content?content=${ID}`, "the workspace fallback is /content?content=<uuid>");
check(throws(() => workspacePathFor("x")), "workspacePathFor throws on a non-UUID");

// ── 2 + 3. The launcher page ────────────────────────────────────────────────
const page = read("app/open/[id]/page.tsx");
check(/normalizeContentId\(/.test(page) && /notFound\(\)/.test(page), "the page normalizes the id and 404s anything else");
check(!/searchParams/.test(page), "the page reads no query string");
const selects = [...page.matchAll(/select:\s*\{([^}]*)\}/g)].map((m) => m[1]!.replace(/\s+/g, ""));
check(selects.length > 0 && selects.every((s) => s === "id:true" || s === "id:true,"), "the page's database read selects only id");

const launcher = read("app/open/[id]/OpenLauncher.tsx");
const navigations = [...launcher.matchAll(/location\.(?:replace\(\s*|href\s*=\s*)([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!);
check(navigations.length >= 3, `the launcher's navigations were found (${navigations.length})`);
for (const target of navigations) {
  check(target === "workspaceHref" || target === "appHref", `the launcher navigates only to workspaceHref / appHref (found ${target})`);
}
check(!/searchParams|location\.search|URLSearchParams/.test(launcher), "the launcher reads no query string");
check(/workspacePathFor\(contentId\)/.test(launcher) && /desktopOpenLink\(contentId\)/.test(launcher), "the launcher builds both URLs from the id");

const proxy = read("proxy.ts");
const prefixes = /PROTECTED_PREFIXES\s*=\s*\[([^\]]*)\]/.exec(proxy)?.[1] ?? "";
check(prefixes.length > 0, "proxy.ts: found PROTECTED_PREFIXES");
check(!/["']\/open["']/.test(prefixes), "/open is not a protected prefix (the app handoff needs no browser session)");

// ── 4. One scheme ───────────────────────────────────────────────────────────
const deepLinks = read("desktop/src/main/deep-links.ts");
const shellScheme = /export const URL_SCHEME\s*=\s*"([^"]+)"/.exec(deepLinks)?.[1];
check(shellScheme === DESKTOP_URL_SCHEME, `the desktop scheme (${shellScheme}) matches DESKTOP_URL_SCHEME (${DESKTOP_URL_SCHEME})`);

// ── 5. In place when the page is listening ──────────────────────────────────
const routeBody = /async function route\([\s\S]*?\n\}/.exec(deepLinks)?.[0] ?? "";
check(routeBody.length > 0, "deep-links.ts: found route()");
check(/canOpenContentInPlace\(/.test(routeBody), "route() asks whether the page can open in place");
check(/type:\s*"native:open-content"/.test(routeBody), "route() sends native:open-content when it can");
check(/loadURL\(noteUrl\(/.test(routeBody), "route() still loads the workspace when it can't");

const bridge = read("desktop/src/main/bridge.ts");
check(/case "web:open-content-ready"/.test(bridge), "the bridge records web:open-content-ready");
check(/did-start-navigation[\s\S]{0,200}openContentReady\.delete/.test(bridge), "a full navigation clears the page's ready flag");

const hook = read("lib/features/content/use-native-open-content.ts");
check(/ready:\s*true/.test(hook) && /ready:\s*false/.test(hook), "the page says ready on mount and un-ready on unmount");
check(/requestOpenContent\(/.test(hook), "the page opens through requestOpenContent (D1)");
check(/normalizeContentId\(/.test(hook), "the page re-validates the id it is handed");
check(/useNativeOpenContent\(\)/.test(read("components/content/MainPanelWorkspace.tsx")), "the workspace mounts useNativeOpenContent");

// ── 6. The id survives sign-in ──────────────────────────────────────────────
const back = `/content?content=${ID}`;
check(safeRedirectPath(back) === back, "safeRedirectPath keeps the path AND the query");
check(safeRedirectPath(`${back}#x`) === `${back}#x`, "safeRedirectPath keeps the hash");
for (const hostile of ["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example", "evil", "", null, undefined]) {
  check(safeRedirectPath(hostile) === "/content", `safeRedirectPath refuses ${JSON.stringify(hostile)}`);
}
check(
  /searchParams\.set\(\s*"redirect"\s*,\s*`\$\{pathname\}\$\{request\.nextUrl\.search\}`\s*\)/.test(proxy),
  "proxy.ts sends signed-out users to /sign-in?redirect=<path + query>",
);
check(!/searchParams\.set\(\s*"from"/.test(proxy), "proxy.ts no longer sets the unread `from` parameter");
for (const file of [
  "app/(auth)/sign-in/page.tsx",
  "app/(auth)/sign-up/page.tsx",
  "app/api/auth/google/route.ts",
  "app/api/auth/google/callback/route.ts",
]) {
  const src = read(file);
  check(/from\s+["']@\/lib\/infrastructure\/auth\/safe-redirect["']/.test(src), `${file} uses the shared safeRedirectPath`);
  check(!/function\s+safeRedirectPath/.test(src), `${file} has no private copy of safeRedirectPath`);
}

if (failures > 0) {
  console.error(`\nopen-link:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("open-link:check — UUID-in-path links, no open redirect, nothing revealed, one scheme, in-place opens, id survives sign-in");
