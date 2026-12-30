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
  MAIN_WORKSPACE_REF,
  browserOpenLinkUrl,
  desktopOpenLink,
  normalizeContentId,
  normalizeWorkspaceRef,
  openLinkPath,
  openLinkUrl,
  workspacePathFor,
} from "@/lib/domain/content/open-link";
import { safeRedirectPath } from "@/lib/infrastructure/auth/safe-redirect";
import { CARD_TOOLS } from "@/lib/domain/mcp/cards/note-card";
import {
  ARRANGEMENT_VALUES,
  DEFAULT_ARRANGEMENT,
  isArrangement,
  resolveArrangement,
  DEFAULT_OPEN_IN,
  DEFAULT_PLACEMENT,
  OPEN_IN_VALUES,
  PLACEMENT_VALUES,
  isOpenIn,
  placementOpenOptions,
  resolveOpenIn,
} from "@/lib/domain/content/open-link-preferences";
import { ARRANGE_PARAM, deepLinkLayoutIntent, pickLinkWorkspaceId, searchWithoutMarker, urlAsksToArrange } from "@/lib/domain/workspaces/deep-link-layout";
import {
  LAYOUT_PANES,
  MAX_LAYOUT_ITEMS,
  layoutPath,
  layoutUrl,
  planLayout,
  spreadAcross,
  describeLayout,
  tabsParamFor,
  type LayoutMode,
} from "@/lib/domain/content/workspace-layout-link";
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
check(workspacePathFor(ID) === `/content?content=${ID}&workspace=main&arrange=1`, "the workspace fallback is /content?content=<uuid>&workspace=main&arrange=1: Main by default, marked as a link");
check(throws(() => workspacePathFor("x")), "workspacePathFor throws on a non-UUID");

// ── 2 + 3. The launcher page ────────────────────────────────────────────────
const page = read("app/open/[id]/page.tsx") + read("app/open/[id]/OpenFor.tsx");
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
check(/workspacePathFor\(contentId, workspace\)/.test(launcher) && /desktopOpenLink\(contentId, workspace\)/.test(launcher), "the launcher builds both URLs from the id and the workspace");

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
const aiOpen = read("lib/features/content/use-ai-open-requests.ts");
const openNowBody = /export function openNow\([\s\S]*?\n\}/.exec(aiOpen)?.[0] ?? "";
check(openNowBody.length > 0, "use-ai-open-requests.ts: found openNow()");
check(/openNow\(contentId,\s*normalizeWorkspaceRef\(message\.workspace\)\)/.test(hook), "the page hands the item and the link's workspace to openNow (the one open path)");
check(/requestOpenContent\(/.test(openNowBody), "openNow opens through requestOpenContent (D1)");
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
check(/your call; offering both, app and browser, is recommended/.test(instructions) && /can't open digitalgarden: links, but openUrls\.launcher/.test(instructions), "the server instructions leave the choice to the model, recommend both links, and name the chat where the app link is dead");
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
check(/openNow\(/.test(onMessage), "the desktop hook opens per message through openNow");
check(/useSettingsStore\.getState\(\)\.links\?\.placement/.test(openNowBody), "openNow reads the placement when the link arrives, not when the page mounted");
check(/placementOpenOptions\(/.test(openNowBody) && /resolveOppositePane\(/.test(openNowBody), "openNow turns it into open options through placementOpenOptions");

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

// ── 10. Layout links: ONE link that arranges related items ──────────────────
// The grammar is the workspace's own (MainPanelWorkspace reads it, the content
// store writes it). Three things must never drift apart: the planner's choice,
// the URL it writes, and what the app actually reads.
const ID2 = "11111111-2222-4333-8444-555555555555";
const ID3 = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const ID4 = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const ids4 = [ID, ID2, ID3, ID4];

check(ARRANGEMENT_VALUES.length === 3 && DEFAULT_ARRANGEMENT === "auto", "the arrangement choices are auto · tabs · split, and auto is the default");
check(isArrangement("auto") && isArrangement("tabs") && isArrangement("split") && !isArrangement("grid") && !isArrangement(undefined), "only the three values are arrangements");
check(resolveArrangement("grid") === "auto" && resolveArrangement(undefined) === "auto" && resolveArrangement("tabs") === "tabs", "a stale or unknown stored value falls back to the default");

// The default rule: up to 4 items → a pane each; 5 or more → spread over a quad as tabs.
const auto = (n: number, hint?: "side-by-side" | "stacked" | "tabs") => planLayout(n, "auto", hint);
check(auto(1).layout === "single" && !auto(1).tabs, "one item is one pane, whatever the preference");
check(auto(2).layout === "dual-vertical" && !auto(2).tabs, "auto: two items side by side");
check(auto(3).layout === "quad" && !auto(3).tabs, "auto: three items get a pane each (a quad with one pane empty)");
check(auto(4).layout === "quad" && !auto(4).tabs, "auto: FOUR items get a pane each (a full quad), not one tab strip");
check(auto(9).layout === "quad" && !auto(9).tabs && auto(9).reason === "spread", "auto: five or more are spread over a quad as tabs");
check(auto(5).layout === "quad" && auto(5).reason === "spread" && auto(4).reason === "default", "four is a pane each; five is the first spread");
check(planLayout(2, "tabs").tabs && planLayout(3, "tabs").tabs, "tabs preference: never split");
check(planLayout(2, "split").layout === "dual-vertical" && planLayout(4, "split").layout === "quad", "split preference: a pane each, up to four");
check(planLayout(5, "split").layout === "quad" && !planLayout(5, "split").tabs && planLayout(5, "split").reason === "spread", "split preference: more than four items are spread over a quad, not piled into tabs");
check(auto(2, "stacked").layout === "dual-horizontal", "asked for stacked: one above the other");
check(planLayout(2, "tabs", "side-by-side").layout === "dual-vertical", "what the person asked for in the chat beats their saved preference");
check(planLayout(3, "auto", "tabs").tabs, "asked for tabs: tabs, even for three");
check(auto(4, "side-by-side").layout === "quad" && !auto(4, "side-by-side").tabs, "asked to see four side by side: they get a quad, not tabs");
check(auto(6, "side-by-side").layout === "dual-vertical" && auto(6, "stacked").layout === "dual-horizontal" && auto(6, "tabs").tabs, "six items: the geometry asked for, spread over its panes; \"tabs\" still one strip");
check(planLayout(MAX_LAYOUT_ITEMS + 1, "auto").tabs && planLayout(MAX_LAYOUT_ITEMS + 1, "auto").reason === "too-many", "past what one link carries: the one layout that can hold them all");
check(auto(0).layout === "single" && auto(-3).layout === "single" && auto(2.9).layout === "dual-vertical", "a nonsense count never throws");

// The URL: parse it back the way the app does.
const q = (path: string | null) => new URL(path ?? "/x", "https://g.example").searchParams;
check(layoutPath([ID], auto(1)) === workspacePathFor(ID), "one item is exactly the workspace fallback link");
const two = q(layoutPath([ID, ID2], auto(2)));
check(two.get("content") === ID && two.get("layout") === "dual-vertical" && two.get("tabs_top_left") === ID && two.get("tabs_top_right") === ID2, "two items: content= is the first; each pane gets one");
const stacked = q(layoutPath([ID, ID2], auto(2, "stacked")));
check(stacked.get("layout") === "dual-horizontal" && stacked.get("tabs_bottom_left") === ID2, "stacked puts the second item in the BOTTOM-left pane (what dual-horizontal shows)");
const three = q(layoutPath([ID, ID2, ID3], auto(3)));
check(three.get("layout") === "quad" && three.get("tabs_bottom_left") === ID3 && three.get("tabs_bottom_right") === null, "three items fill top-left, top-right, bottom-left; bottom-right stays empty");
const four = q(layoutPath(ids4, auto(4)));
check(four.get("layout") === "quad" && four.get("tabs_top_left") === ids4[0] && four.get("tabs_top_right") === ids4[1] && four.get("tabs_bottom_left") === ids4[2] && four.get("tabs_bottom_right") === ids4[3], "four items: a full quad, one item per pane");
const tabbed = q(layoutPath(ids4, planLayout(4, "tabs")));
check(tabbed.get("layout") === null && tabbed.get("tabs_top_left") === ids4.join(",") && tabbed.get("content") === ID, "the tabs preference: no layout, all tabs of the one pane, the first in focus");
check(layoutPath([ID, ID.toUpperCase(), ID2], auto(2)) === layoutPath([ID, ID2], auto(2)), "duplicates (any case) collapse to one");
check(layoutPath(["nope", "../x"], auto(2)) === null, "no valid id, no link");
check(!layoutPath([ID, "nope", ID2], auto(3))!.includes("nope"), "a non-UUID is dropped, never written into the URL");
const many = Array.from({ length: 30 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
check(q(layoutPath(many, planLayout(30, "auto"))).get("tabs_top_left")!.split(",").length === MAX_LAYOUT_ITEMS, `one link carries at most ${MAX_LAYOUT_ITEMS} items`);
const overflow = q(layoutPath(ids4, { layout: "dual-vertical", tabs: false, reason: "asked" }));
check(overflow.get("tabs_top_left") === `${ID},${ID2}` && overflow.get("tabs_top_right") === `${ID3},${ID4}`, "a plan with too few panes spreads the items evenly as tabs, never drops one");
// Even spread (owner, 2026-12-18): 12 over a quad is 3 each; the AI's order is kept; nothing is dropped.
check(JSON.stringify(spreadAcross([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4).map((g) => g.length)) === "[3,3,3,3]", "12 items over four panes: three each");
check(JSON.stringify(spreadAcross(Array.from({ length: 13 }, (_, i) => i), 4).map((g) => g.length)) === "[4,3,3,3]", "13 items: the earlier panes take the extra (4 + 3 + 3 + 3)");
check(JSON.stringify(spreadAcross([1, 2, 3, 4, 5], 4)) === "[[1,2],[3],[4],[5]]", "five items: consecutive runs, the first item heads the first pane");
check(spreadAcross([1, 2, 3], 4).flat().join() === "1,2,3", "fewer items than panes: one each, the rest empty");
const twelve = many.slice(0, 12);
const spread12 = q(layoutPath(twelve, planLayout(12, "auto")));
check(spread12.get("layout") === "quad" && spread12.get("content") === twelve[0] && spread12.get("tabs_top_left") === twelve.slice(0, 3).join(",") && spread12.get("tabs_bottom_right") === twelve.slice(9).join(","), "twelve items: a quad, three tabs a pane, the first in focus");
const spread13 = q(layoutPath(many.slice(0, 13), planLayout(13, "auto")));
check(spread13.get("tabs_top_left")!.split(",").length === 4 && spread13.get("tabs_bottom_right")!.split(",").length === 3, "thirteen is the most one link carries: 4 + 3 + 3 + 3");
const sixSide = q(layoutPath(many.slice(0, 6), planLayout(6, "auto", "side-by-side")));
check(sixSide.get("layout") === "dual-vertical" && sixSide.get("tabs_top_left")!.split(",").length === 3 && sixSide.get("tabs_top_right")!.split(",").length === 3 && sixSide.get("tabs_bottom_left") === null, "six side by side: two panes, three tabs each");
check(/spread over 4 panes in a grid, as tabs \(3 \+ 3 \+ 3 \+ 3\)/.test(describeLayout(planLayout(12, "auto"), 12)), "the model is told how twelve items were spread");
check(MAX_LAYOUT_ITEMS === 13, "one link carries at most thirteen items");
// The tool's schema is the other half of that number: `id` plus `alongside` is what one link carries.
const mcpSchemas = read("lib/domain/mcp/schemas.ts");
check(new RegExp(`alongside: z\\s*\\.array\\(z\\.string\\(\\)\\)\\s*\\.max\\(${MAX_LAYOUT_ITEMS - 1}\\)`).test(mcpSchemas), "garden_open's `alongside` takes exactly one fewer than a link carries (the primary id is the other)");
check(layoutUrl("https://thinketh.is/", [ID, ID2], auto(2))!.startsWith("https://thinketh.is/content?"), "the URL is absolute on the request's origin");
check(layoutUrl("https://thinketh.is", ["x"], auto(1)) === null, "layoutUrl is null when no id is valid");
check(tabsParamFor("top-left") === "tabs_top_left" && tabsParamFor("bottom-right") === "tabs_bottom_right", "pane names become the app's tabs_* parameters");

// The places that know the grammar agree.
const workspaceSrc = read("components/content/MainPanelWorkspace.tsx");
for (const param of ["tabs_top_left", "tabs_top_right", "tabs_bottom_left", "tabs_bottom_right"]) {
  check(workspaceSrc.includes(`"${param}"`), `the workspace reads ${param}`);
}
check(/urlParams\.get\("layout"\)/.test(workspaceSrc) && /"dual-vertical"/.test(workspaceSrc) && /"dual-horizontal"/.test(workspaceSrc) && /"quad"/.test(workspaceSrc), "the workspace reads layout= with dual-vertical, dual-horizontal and quad");
const contentStore = read("state/content-store.ts");
const visible = /const LAYOUT_VISIBLE_PANES[\s\S]*?\n\};/.exec(contentStore)?.[0] ?? "";
const paneIds: Record<string, string> = { TOP_LEFT_PANE_ID: "top-left", TOP_RIGHT_PANE_ID: "top-right", BOTTOM_LEFT_PANE_ID: "bottom-left", BOTTOM_RIGHT_PANE_ID: "bottom-right" };
for (const mode of ["single", "dual-vertical", "dual-horizontal"] as LayoutMode[]) {
  const m = new RegExp(`"?${mode}"?:\\s*\\[([^\\]]*)\\]`).exec(visible);
  const panes = (m?.[1] ?? "").split(",").map((x) => paneIds[x.trim()]).filter(Boolean);
  check(JSON.stringify(panes) === JSON.stringify(LAYOUT_PANES[mode]), `${mode} shows ${LAYOUT_PANES[mode].join(" + ")} in the store too (the planner fills the panes the layout shows)`);
}
check(/quad:\s*\[\.\.\.WORKSPACE_PANE_IDS\]/.test(visible), "quad shows all four panes in the store too");

// The tool: reach per item, no queue, no writes; the setting is read; the model is told.
const layoutTool = read("lib/domain/mcp/tools/open-layout.ts");
const lReach = layoutTool.indexOf("scope.nodeInScope(id)");
const lFind = layoutTool.indexOf("prisma.contentNode.findMany");
const lSettings = layoutTool.indexOf("getUserSettings(");
const lPlan = layoutTool.indexOf("planLayout(");
check(lReach > 0 && lReach < lFind && lFind < lSettings && lSettings < lPlan, "layout: reach for EACH item, then the items, then the setting, then the plan");
check(/ownerId: scope\.userId, deletedAt: null/.test(layoutTool) && /id: \{ in: reachable \}/.test(layoutTool), "layout: only reachable, own, undeleted items");
check(!/enqueueOpen|isWindowAlive/.test(layoutTool.replace(/\/\*[\s\S]*?\*\//g, "")), "layout: nothing is queued — a layout is a link, not an open request");
check(!/prisma\.\w+\.(create|update|delete|upsert)|writeNoteContent|createRows/.test(layoutTool), "layout: writes nothing to the user's content");
check(/resolveArrangement\(settings\.links\?\.arrangement\)/.test(layoutTool) && /args\.arrange \?\? null/.test(layoutTool), "layout: the saved preference is read, and the person's words in the chat override it");
check(/leftOut/.test(layoutTool) && /can't see it open/.test(layoutTool), "layout: says which items were left out, and never claims it opened");
check(/principal\.origin/.test(layoutTool), "layout: the link is on the request's public origin");
check(/args\.alongside && args\.alongside\.length > 0\) return openLayoutForUser/.test(read("lib/domain/mcp/tools/open.ts")), "garden_open routes alongside to the layout flow, before anything is queued");
const serverSrc = read("lib/domain/mcp/server.ts");
check(/garden_open with id plus alongside/.test(serverSrc) && /layout=dual-vertical/.test(serverSrc) && /dual-horizontal/.test(serverSrc) && /tabs_top_left/.test(serverSrc), "the server instructions teach the layout parameters and the tool");
check(/Let garden_open build it/.test(serverSrc), "the instructions tell the model to let the tool build the URL");
check(/z\.enum\(ARRANGEMENT_VALUES\)/.test(validation) && /arrangement:\s*DEFAULT_ARRANGEMENT/.test(validation), "the arrangement setting is in the schema and the defaults");
for (const value of ARRANGEMENT_VALUES) {
  check(new RegExp(`value:\\s*"${value}"`).test(linksPage), `the settings page offers arrangement "${value}"`);
}


// ── 11. An arranged link survives the saved workspace — only if it SAYS so ────
// The workspace restores from the URL, then the saved workspace replaces it. A
// stale address (the app writes layout= and tabs_* into its own URL) must keep
// being dropped (owner bug 2), so an arranged link carries a marker the app never
// writes, and the link builder, the reader and the model's instructions agree on it.
check(ARRANGE_PARAM === "arrange", "the marker is arrange=1");
check(q(layoutPath([ID, ID2], auto(2))).get(ARRANGE_PARAM) === "1" && q(layoutPath(ids4, auto(4))).get(ARRANGE_PARAM) === "1" && q(layoutPath([ID, ID2, ID3], auto(3))).get(ARRANGE_PARAM) === "1", "every multi-item link carries the marker (side by side, tabs, quad)");
check(q(layoutPath([ID], auto(1))).get(ARRANGE_PARAM) === "1", "a single-item link carries the marker too: it names a workspace, and an address that names one is otherwise the app's own saved state");
check(urlAsksToArrange("?content=a&arrange=1") && urlAsksToArrange("arrange=1") && !urlAsksToArrange("?arrange=0") && !urlAsksToArrange("?arrange=true") && !urlAsksToArrange("?layout=quad&tabs_top_left=a,b") && !urlAsksToArrange("") && !urlAsksToArrange(null) && !urlAsksToArrange(undefined), "only arrange=1 asks: a stale address with layout= and tabs_* does not");

const intent = deepLinkLayoutIntent({ layoutMode: "dual-vertical", paneContentIds: { "top-left": [ID], "top-right": [ID2] }, focusContentId: ID });
check(intent?.layoutMode === "dual-vertical" && intent.opens.length === 2, "a two-pane link yields a layout and two opens");
check(intent?.opens[intent.opens.length - 1].contentId === ID && intent.opens[intent.opens.length - 1].focus === true && intent.opens.filter((o) => o.focus).length === 1, "the link's own item is opened last and is the one with focus");
check(intent?.opens.find((o) => o.contentId === ID2)?.paneId === "top-right" && intent.opens.find((o) => o.contentId === ID)?.paneId === "top-left", "each item keeps the pane the link named");
check(deepLinkLayoutIntent({ layoutMode: "single", paneContentIds: { "top-left": [ID] }, focusContentId: ID }) === null, "one item in one pane is not an arrangement (the existing deep-link open handles it)");
check(deepLinkLayoutIntent({ layoutMode: "single", paneContentIds: { "top-left": [ID, ID2, ID3] }, focusContentId: ID })?.opens.length === 3, "several tabs in one pane are an arrangement");
check(deepLinkLayoutIntent({ layoutMode: "dual-vertical", paneContentIds: { "top-left": [ID] }, focusContentId: ID })?.layoutMode === "dual-vertical", "a layout with nothing for the second pane still asks for the layout");
check(deepLinkLayoutIntent({ layoutMode: "quad", paneContentIds: {}, focusContentId: null }) === null, "nothing to open is no intent");
check(deepLinkLayoutIntent({ layoutMode: "dual-vertical", paneContentIds: { "top-left": [ID, ID, "temp-123"], "top-right": [ID2] }, focusContentId: ID })?.opens.length === 2, "duplicates and optimistic temp- ids are never opened");
check(deepLinkLayoutIntent({ layoutMode: "dual-vertical", paneContentIds: { "top-left": [ID], "top-right": [ID2] }, focusContentId: "somebody-else" })?.opens.every((o) => !o.focus) === true, "a focus item that isn't in the link steals no focus");

const wsStore = read("extensions/workplaces/state/workspace-store.ts");
const capAt = wsStore.indexOf("deepLinkLayoutIntent({");
const restoreAt = wsStore.indexOf("restoreContentWorkspace(activeWorkspace);", capAt);
const applyAt = wsStore.indexOf("applyDeepLinkLayout(deepLinkLayout);", restoreAt);
check(capAt > 0 && capAt < restoreAt && restoreAt < applyAt, "the link's layout is captured BEFORE the saved workspace replaces it and re-applied AFTER");
check(/const asksLink =\s*contentStoreOwnerWorkspaceId === null &&[\s\S]*?urlAsksToArrange\(window\.location\.search\)/.test(wsStore) && /hasOpenTabs &&\s*coldStart &&[\s\S]*?asksLink\s*\? deepLinkLayoutIntent/.test(wsStore), "it only runs on a cold start whose address carries arrange=1: a link, never a restore, whatever workspace= says");
check(/directOpenContent\(contentId, \{ pin: true, paneId, focusPane: focus \}\)/.test(wsStore) && /setLayoutMode\(intent\.layoutMode\)/.test(wsStore), "items open through the ordinary open path, pinned, into their pane; the layout is set explicitly");
check(!/closeContent|closeTab|clearAllWorkspaceTabs/.test(/function applyDeepLinkLayout[\s\S]*?\n\}/.exec(wsStore)?.[0] ?? "x"), "arranging a link closes nothing");
check(/content=<id>&arrange=1&layout=/.test(serverSrc) && /without it will not arrange/.test(serverSrc) && /REQUIRED/.test(read("lib/domain/content/workspace-layout-link.ts")), "the grammar puts the marker in the model's link shape and says why it is needed");


// ── 12. Which workspace a link opens in ──────────────────────────────────────
// A link may name the workspace (or workbench) an item belongs in, so related
// content stays together. Nothing is gated: a name that no longer resolves means
// Main, and a link without one means Main.
const WS = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
check(normalizeWorkspaceRef(WS) === WS && normalizeWorkspaceRef(WS.toUpperCase()) === WS, "a workspace reference is a UUID, lowercased");
check(normalizeWorkspaceRef("main") === MAIN_WORKSPACE_REF && normalizeWorkspaceRef(" MAIN ") === "main", "or the word main");
check(normalizeWorkspaceRef("../x") === null && normalizeWorkspaceRef(`${WS}/x`) === null && normalizeWorkspaceRef("my-workspace") === null && normalizeWorkspaceRef(7) === null, "anything else is refused (no slug, no path, no query)");
check(openLinkPath(ID, WS) === `/open/${ID}/w/${WS}` && openLinkPath(ID, "main") === openLinkPath(ID) && openLinkPath(ID, null) === `/open/${ID}`, "the launcher path carries the workspace in the PATH; Main and none are the same link");
check(browserOpenLinkUrl(ORIGIN, ID, WS) === `${ORIGIN}/open/${ID}/w/${WS}/web` && openLinkUrl(ORIGIN, ID, WS) === `${ORIGIN}/open/${ID}/w/${WS}`, "the browser and launcher URLs carry it too");
check(desktopOpenLink(ID, WS) === `digitalgarden://open/${ID}/${WS}` && desktopOpenLink(ID, "main") === desktopOpenLink(ID), "the desktop link carries it after the id");
check(throws(() => openLinkPath(ID, "nope")) && throws(() => desktopOpenLink(ID, "../x")) && throws(() => workspacePathFor(ID, "nope")), "a bad workspace reference throws: callers validate first");
check(workspacePathFor(ID, WS) === `/content?content=${ID}&workspace=${WS}&arrange=1`, "the web link names the workspace and carries the marker");
check(q(layoutPath([ID, ID2], auto(2), WS)).get("workspace") === WS && q(layoutPath([ID, ID2], auto(2))).get("workspace") === "main", "an arranged link names its workspace; Main when none is given");
check(q(layoutPath([ID, ID2], auto(2), "garbage")).get("workspace") === "main", "an unusable workspace never reaches the URL");

const accounts = [{ id: WS, isMain: false }, { id: "aaaaaaaa-0000-4000-8000-000000000001", isMain: true }];
check(pickLinkWorkspaceId(accounts, WS) === WS, "a link opens in the workspace it names");
check(pickLinkWorkspaceId(accounts, WS.toUpperCase()) === WS, "…whatever the case");
check(pickLinkWorkspaceId(accounts, "main") === "aaaaaaaa-0000-4000-8000-000000000001" && pickLinkWorkspaceId(accounts, null) === "aaaaaaaa-0000-4000-8000-000000000001" && pickLinkWorkspaceId(accounts, undefined) === "aaaaaaaa-0000-4000-8000-000000000001", "main, or none, is Main");
check(pickLinkWorkspaceId(accounts, "bbbbbbbb-0000-4000-8000-000000000002") === "aaaaaaaa-0000-4000-8000-000000000001", "a workspace that is gone (archived, expired, deleted) is Main: the open is never refused");
check(pickLinkWorkspaceId([{ id: WS }], "x") === null && pickLinkWorkspaceId([], WS) === null, "no Main at all is null, not a throw");
check(searchWithoutMarker("?content=a&workspace=b&arrange=1&layout=quad") === "?content=a&workspace=b&layout=quad" && searchWithoutMarker("?arrange=1") === "" && searchWithoutMarker("") === "", "consuming a link takes out ONLY the marker");

const launcherRoute = read("app/open/[id]/w/[workspaceId]/page.tsx");
check(/normalizeWorkspaceRef\(/.test(launcherRoute) && /notFound\(\)/.test(launcherRoute), "the workspace launcher validates the segment (a non-reference is a 404)");
check(/<OpenFor[\s\S]*?workspace=\{workspace\}/.test(launcherRoute) && /<OpenLauncher[\s\S]*?workspace=\{workspace\}/.test(read("app/open/[id]/OpenFor.tsx")), "…and hands it to the launcher");
const wsWebRoute = read("app/open/[id]/w/[workspaceId]/web/route.ts");
check(/Location:\s*workspacePathFor\(contentId, workspace\)/.test(wsWebRoute) && /normalizeWorkspaceRef\(/.test(wsWebRoute), "the workspace /web route redirects only to the path built from the validated id and reference");
check(/workspacePathFor\(contentId, workspace\)/.test(launcher) && /desktopOpenLink\(contentId, workspace\)/.test(launcher), "the launcher builds both URLs from the id AND the workspace");

if (failures > 0) {
  console.error(`\nopen-link:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("open-link:check — UUID-in-path links, no open redirect, nothing revealed, one scheme, in-place opens, id survives sign-in, MCP results link, the person's link choices honoured, layout links arrange related items");
