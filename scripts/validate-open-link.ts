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
 *   8. THE PERSON'S CHOICE IS HONOURED, AND EVERY CHOICE HAS A CONTROL. A saved
 *      "Open garden links in" wins over this browser's guess; "ask" never hands
 *      off on its own; the desktop hook applies "Where in the app" at the moment a
 *      link arrives; the settings are registered (schema, defaults, store, page,
 *      sidebar) and every row carries an (i).
 *   9. THE LINK STYLE IS THE PERSON'S CHOICE, THE OTHER IS ALWAYS OFFERED. An MCP
 *      result's first link follows "Open garden links in" (desktop → the app
 *      scheme, no browser tab; browser → `/open/<id>/web`; ask → the launcher),
 *      the line names the other ways so the model can present one on purpose, and
 *      `/open/<id>/web` is a server redirect to the workspace that never reads the
 *      database and can't leave the site.
 *   7. EVERY MCP RESULT THAT NAMES AN ITEM LINKS TO IT. Single-item tools end
 *      with `openUrl` (text + structuredContent); lists carry one
 *      `openUrlTemplate`. Errors, refusals and non-UUIDs get no link. The
 *      origin is the request's public origin, stamped on the principal.
 *
 * Run: pnpm open-link:check  (OPEN_LINK_ROOT=<copy> to mutation-test)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DESKTOP_URL_SCHEME,
  browserOpenLinkUrl,
  desktopOpenLink,
  normalizeContentId,
  openLinkPath,
  openLinkUrl,
  workspacePathFor,
} from "@/lib/domain/content/open-link";
import { safeRedirectPath } from "@/lib/infrastructure/auth/safe-redirect";
import { CARD_TOOLS } from "@/lib/domain/mcp/cards/note-card";
import {
  DEFAULT_OPEN_IN,
  DEFAULT_PLACEMENT,
  OPEN_IN_VALUES,
  PLACEMENT_VALUES,
  isOpenIn,
  placementOpenOptions,
  resolveOpenIn,
} from "@/lib/domain/content/open-link-preferences";
import {
  linkedItemId,
  ok,
  OPEN_URL_LABEL,
  refuse,
  withOpenUrl,
  withOpenUrlTemplate,
  type McpToolResult,
} from "@/lib/domain/mcp/results";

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

// ── 7. MCP results link to their item ───────────────────────────────────────
const ORIGIN = "https://garden.example";
const linked = withOpenUrl(ok("Read it.", { id: ID }), ORIGIN, ID.toUpperCase(), "ask");
check(linked.structuredContent?.openUrl === `${ORIGIN}/open/${ID}`, "withOpenUrl puts openUrl in structuredContent");
const lastText = (r: McpToolResult) => {
  const b = r.content[r.content.length - 1];
  return b && b.type === "text" ? b.text : "";
};
check(lastText(linked).startsWith(`${OPEN_URL_LABEL} ${ORIGIN}/open/${ID} `), "withOpenUrl adds the link as the last text line");
check(linked.structuredContent?.id === ID, "withOpenUrl keeps the result's own fields");
const refused = refuse("No.");
for (const pref of OPEN_IN_VALUES) {
  check(withOpenUrl(refused, ORIGIN, ID, pref) === refused, `a refusal gets no link (${pref})`);
  const noId = ok("x");
  check(withOpenUrl(noId, ORIGIN, "My Table", pref) === noId, `a non-UUID gets no link (${pref})`);
  const input = { inputRequired: true };
  check(withOpenUrl(input, ORIGIN, ID, pref) === input, `an input request passes through (${pref})`);
}

// 9. The link style follows the person's choice, and the other way is always named.
const DESKTOP = `${DESKTOP_URL_SCHEME}://open/${ID}`;
const BROWSER = `${ORIGIN}/open/${ID}/web`;
const LAUNCHER = `${ORIGIN}/open/${ID}`;
check(browserOpenLinkUrl(ORIGIN, ID.toUpperCase()) === BROWSER, "the browser link is /open/<uuid>/web, id lowercased, in the path");
const styled = Object.fromEntries(
  OPEN_IN_VALUES.map((pref) => [pref, withOpenUrl(ok("Read it.", { id: ID }), ORIGIN, ID, pref)]),
) as Record<(typeof OPEN_IN_VALUES)[number], McpToolResult>;
check(styled.desktop.structuredContent?.openUrl === DESKTOP, "desktop: openUrl is the app link, no browser tab on the way");
check(styled.browser.structuredContent?.openUrl === BROWSER, "browser: openUrl is the direct browser link");
check(styled.ask.structuredContent?.openUrl === LAUNCHER, "ask: openUrl is the launcher, which asks");
for (const pref of OPEN_IN_VALUES) {
  const urls = styled[pref].structuredContent?.openUrls as Record<string, string> | undefined;
  check(urls?.desktop === DESKTOP && urls?.browser === BROWSER && urls?.launcher === LAUNCHER, `${pref}: openUrls names every way to open it`);
  const line = lastText(styled[pref]);
  check(line.startsWith(`${OPEN_URL_LABEL} ${urls?.[pref === "ask" ? "launcher" : pref]} `), `${pref}: the person's choice is the FIRST link on the line`);
  check(line.includes(DESKTOP) && line.includes(BROWSER), `${pref}: the line names the app AND the browser link, so the model can choose`);
  check(!line.includes("\n"), `${pref}: still ONE line`);
}
// The browser link starts with the launcher's path, so take it out before looking for the launcher.
const withoutBrowser = (r: McpToolResult) => lastText(r).split(BROWSER).join("");
check(!withoutBrowser(styled.desktop).includes(LAUNCHER) && !withoutBrowser(styled.browser).includes(LAUNCHER), "a direct choice does not spend tokens on the launcher too");

const listedResult = withOpenUrlTemplate(ok("hits", { hits: [] }), `${ORIGIN}/`, "ask");
check(listedResult.structuredContent?.openUrlTemplate === `${ORIGIN}/open/{id}`, "lists carry one /open/{id} template (ask)");
const listedDesktop = withOpenUrlTemplate(ok("hits", { hits: [] }), ORIGIN, "desktop");
check(listedDesktop.structuredContent?.openUrlTemplate === `${DESKTOP_URL_SCHEME}://open/{id}`, "lists carry ONE app template for a desktop choice");
const listedBrowser = withOpenUrlTemplate(ok("hits", { hits: [] }), ORIGIN, "browser");
check(listedBrowser.structuredContent?.openUrlTemplate === `${ORIGIN}/open/{id}/web`, "lists carry ONE browser template for a browser choice");
const templates = listedDesktop.structuredContent?.openUrlTemplates as Record<string, string> | undefined;
check(!!templates && Object.values(templates).every((t) => t.includes("{id}")), "every list template keeps its {id} placeholder");
check(lastText(listedDesktop).includes("{id}") && lastText(listedDesktop).includes(`${ORIGIN}/open/{id}/web`), "the list line names the other way too");
check(withOpenUrlTemplate(refused, ORIGIN, "desktop") === refused, "a refused list gets no template");

// The browser link: a redirect, not a page.
const webRoute = read("app/open/[id]/web/route.ts");
check(/normalizeContentId\(/.test(webRoute) && /notFound\(\)/.test(webRoute), "the browser route 404s on a non-UUID");
check(/Location:\s*workspacePathFor\(contentId\)/.test(webRoute), "the browser route redirects only to the workspace path built from the id");
check(!/prisma|searchParams|req\.url|\.nextUrl/.test(webRoute.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), "the browser route reads no database, no query, no request URL");

const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
check(linkedItemId({ id: OTHER }, ok("created", { id: ID })) === ID, "the result's own id wins over the input's");
check(linkedItemId({ database: "Jobs" }, ok("rows", { database: ID })) === ID, "a database named by title links through its resolved id");
check(linkedItemId({ noteId: ID.toUpperCase() }, ok("done")) === ID, "the input's id is the fallback");
check(linkedItemId({ database: "Jobs" }, ok("done")) === null, "no UUID anywhere, no link");

const auth = read("lib/domain/mcp/auth.ts");
check(/origin:\s*getPublicOrigin\(req\)/.test(auth), "the principal carries the request's public origin");
const mcpServer = read("lib/domain/mcp/server.ts");
const wrappedBy = (tool: string): string | null => {
  const at = mcpServer.indexOf(`"${tool}",`);
  if (at < 0) return null;
  return /(with(?:Linked|Listed|Card)?Session)\(/.exec(mcpServer.slice(at))?.[1] ?? null;
};
for (const tool of [
  "garden_read",
  "garden_query_rows",
  "garden_insert_rows",
  "garden_update_rows",
  "garden_delete_rows",
  "garden_change_columns",
  "garden_rename_columns",
  "garden_delete_columns",
  "garden_write_note",
  "garden_write_code",
  "garden_upload_file",
  "garden_create_folder",
  "garden_insert_block",
  "garden_update_block",
  "garden_update_ai_context",
]) {
  // The card tools wrap withLinkedSession's link AND add the card (mcp:apps:check pins both).
  const want = CARD_TOOLS.includes(tool as (typeof CARD_TOOLS)[number]) ? "withCardSession" : "withLinkedSession";
  check(wrappedBy(tool) === want, `${tool} result carries its item's openUrl (want ${want}, found ${wrappedBy(tool)})`);
}
for (const tool of ["garden_search", "garden_list_tree"]) {
  check(wrappedBy(tool) === "withListedSession", `${tool} result carries the openUrlTemplate (found ${wrappedBy(tool)})`);
}
check(/withOpenUrl\(result, s\.principal\.origin, itemId, itemId \? await openInFor\(s\.principal\.userId\) : "ask"\)/.test(mcpServer), "withLinkedSession links the item linkedItemId finds, in the person's chosen style");
check(/withOpenUrl\(result, s\.principal\.origin, itemId, itemId \? await openInFor/.test(mcpServer.slice(mcpServer.indexOf("function withCardSession"))), "withCardSession links in the person's chosen style");
check(/withOpenUrlTemplate\(result, s\.principal\.origin, await openInFor\(s\.principal\.userId\)\)/.test(mcpServer), "withListedSession templates in the person's chosen style");
const openIn = read("lib/domain/mcp/open-in.ts");
const openInCatch = /catch \(error\) \{[\s\S]*?\n  \}/.exec(openIn)?.[0] ?? "";
check(/resolveOpenIn\(settings\.links\?\.openIn, null\)/.test(openIn), "the link style comes from the saved choice");
check(/return resolveOpenIn\(null, null\)/.test(openInCatch) && !/\bthrow\b/.test(openInCatch), "an unreadable setting falls back to the default instead of failing the tool");
const instructions = /SERVER_INSTRUCTIONS = `[\s\S]*?`;/.exec(mcpServer)?.[0] ?? "";
check(/Open in the garden/.test(instructions) && /offer that link/.test(instructions), "the server instructions name the link and tell the model to offer it");
check(/first link is the way the user chose/.test(instructions) && /Present another when/.test(instructions), "the server instructions tell the model the first link is the user's choice and when to present another");
const card = read("lib/domain/mcp/cards/note-card.ts");
check(/safeOpenUrl\(sc\.openUrl\)\s*\|\|\s*safeOpenUrl\(sc\.openUrls/.test(card), "the note card falls back to the https launcher link when the chosen link is the app scheme");

// ── 8. The person's choice ──────────────────────────────────────────────────
check(DEFAULT_OPEN_IN === "desktop" && DEFAULT_PLACEMENT === "tab", "defaults: try the desktop app, open as a new tab");
check(resolveOpenIn("browser", null) === "browser", "a saved 'browser' choice is honoured");
check(resolveOpenIn("ask", null) === "ask", "a saved 'ask' choice is honoured");
check(resolveOpenIn("desktop", "browser") === "desktop", "a saved account choice beats this browser's flag");
check(resolveOpenIn(null, "browser") === "browser", "signed out: this browser's 'always browser' flag applies");
check(resolveOpenIn(null, null) === "desktop", "nothing known: try the desktop app");
check(resolveOpenIn("nonsense", null) === "desktop", "an unknown stored value falls back to the default");
check(!isOpenIn("nonsense") && !isOpenIn(undefined) && OPEN_IN_VALUES.every(isOpenIn), "isOpenIn accepts exactly the known values");
check(JSON.stringify(placementOpenOptions("tab", "a", "b")) === '{"pin":true}', "placement 'tab' pins a new tab in the active pane");
check(JSON.stringify(placementOpenOptions("current", "a", "b")) === "{}", "placement 'current' replaces the preview tab (no pin)");
check(JSON.stringify(placementOpenOptions("opposite", "a", "b")) === '{"pin":true,"paneId":"b"}', "placement 'opposite' targets the other pane");
check(JSON.stringify(placementOpenOptions("opposite", "a", "a")) === '{"pin":true}', "placement 'opposite' with one pane is a new tab");
check(JSON.stringify(placementOpenOptions("opposite", "a", null)) === '{"pin":true}', "placement 'opposite' with no opposite pane is a new tab");
check(JSON.stringify(placementOpenOptions("bogus", "a", "b")) === '{"pin":true}', "an unknown placement falls back to a new tab");

// The launcher applies it.
check(/getUserSettings\(session\.user\.id\)/.test(page) && /openIn=\{openIn\}/.test(page), "the page reads the signed-in person's saved choice and passes it to the launcher");
check(/resolveOpenIn\(openIn,/.test(launcher), "the launcher resolves the saved choice through resolveOpenIn");
const askIndex = launcher.search(/if \(asking\) return;/);
const handoffIndex = launcher.search(/window\.location\.href\s*=\s*appHref/);
check(askIndex > 0 && handoffIndex > askIndex, "'ask' returns before the launcher hands the link to the app");
check(/useState<Phase>\(asking \? "choose" : "trying"\)/.test(launcher), "'ask' starts on the choice screen");
check(/rememberAccountChoice\("browser"\)/.test(launcher) && /keepalive:\s*true/.test(launcher), "'Always open in this browser' is saved to the account and survives the navigation");
check(/links:\s*\{\s*openIn\s*\}/.test(launcher), "the launcher saves only the links.openIn delta");

// The desktop hook applies placement when the link arrives, not when the page mounted.
const onMessage = /onNativeShellMessage\(\(message\) => \{[\s\S]*?\n    \}\);/.exec(hook)?.[0] ?? "";
check(/useSettingsStore\.getState\(\)\.links\?\.placement/.test(onMessage), "the desktop hook reads the placement per message");
check(/placementOpenOptions\(/.test(onMessage) && /resolveOppositePane\(/.test(onMessage), "the desktop hook turns it into open options through placementOpenOptions");

// Registered everywhere a setting must be.
const validation = read("lib/features/settings/validation.ts");
check(/linksSettingsSchema/.test(validation) && /links:\s*linksSettingsSchema/.test(validation), "the links section is in userSettingsSchema");
check(/z\.enum\(OPEN_IN_VALUES\)/.test(validation) && /z\.enum\(PLACEMENT_VALUES\)/.test(validation), "the schema takes its values from open-link-preferences");
check(/links:\s*\{\s*openIn:\s*DEFAULT_OPEN_IN,\s*placement:\s*DEFAULT_PLACEMENT/.test(validation), "DEFAULT_SETTINGS carries the links defaults");
const store = read("state/settings-store.ts");
check(/setLinksSettings:\s*async/.test(store), "the store has setLinksSettings");
check(/saveToBackend\(\{\s*links\s*\}/.test(store), "setLinksSettings sends only its delta");
check(/links:\s*current\.links/.test(store), "the whole-snapshot save list includes links");

// The page: a control and an (i) for every choice.
const linksPage = read("app/(authenticated)/settings/links/page.tsx");
for (const value of OPEN_IN_VALUES) {
  check(new RegExp(`value:\\s*"${value}"`).test(linksPage), `the settings page offers openIn "${value}"`);
}
for (const value of PLACEMENT_VALUES) {
  check(new RegExp(`value:\\s*"${value}"`).test(linksPage), `the settings page offers placement "${value}"`);
}
const rows = [...linksPage.matchAll(/<SettingRow\b[\s\S]*?>/g)].map((m) => m[0]);
check(rows.length >= 2, `the settings page has its rows (${rows.length})`);
for (const row of rows) check(/\binfo=/.test(row), `every setting row carries an (i): ${/label="([^"]+)"/.exec(row)?.[1]}`);
check(/href:\s*"\/settings\/links"/.test(read("components/settings/SettingsSidebar.tsx")), "the settings sidebar links to /settings/links");
const settingRow = read("components/settings/ui/SettingRow.tsx");
check(/info\?:\s*string/.test(settingRow) && /<InfoTip\b/.test(settingRow), "SettingRow renders an (i) from its info prop");
const infoTip = read("components/settings/ui/InfoTip.tsx");
check(/aria-describedby=\{descriptionId\}/.test(infoTip) && /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/.test(infoTip), "the (i) is described for screen readers and doesn't steal focus");

if (failures > 0) {
  console.error(`\nopen-link:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("open-link:check — UUID-in-path links, no open redirect, nothing revealed, one scheme, in-place opens, id survives sign-in, MCP results link, the person's link choices honoured");
