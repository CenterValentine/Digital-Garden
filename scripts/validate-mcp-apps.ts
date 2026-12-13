/**
 * MCP Apps gate (MCP-APPS-PLAN §2, §13): the note card is an enhancement that
 * must never cost a host without MCP Apps anything, never leak what the model
 * should not read, and never run anything it should not.
 *
 *   1. THE CARD NEVER REPLACES THE LINK. `withCardMeta` adds `_meta` and
 *      nothing else: `content` and `structuredContent` come back byte for byte,
 *      so the text line + `openUrl` the link layer added survive. Errors and
 *      missing items pass through as the same object.
 *   2. CARD-ONLY FACTS STAY OUT OF WHAT THE MODEL READS. title, trail, type and
 *      edit time live under `_meta["garden/card"]`; `structuredContent` gains
 *      none of them (principle 3: model-visible context is the user's money).
 *   3. THE TRAIL IS BOUNDED. At most 3 ancestors, "…" when cut, blanks dropped,
 *      titles capped — one odd title can't bloat a card.
 *   4. THE VIEW IS A LOCKED BOX. No innerHTML, no eval, no network, no external
 *      URLs; every host message is checked against window.parent; the open
 *      link is validated; the teardown request is answered. Read from the HTML
 *      the server actually serves.
 *   5. THE HANDSHAKE IS THE SPEC'S. ui/initialize carries both appCapabilities
 *      and clientInfo (the spec's own text disagrees on the name), then
 *      ui/notifications/initialized.
 *   6. THE SERVER SAYS SO, in both protocol eras. Exactly the four card tools
 *      link to the card's versioned ui:// URI; the status helper is app-only;
 *      the resource is served with the MCP Apps MIME type and an explicit,
 *      EMPTY CSP.
 *   7. THE STATUS HELPER REVEALS NOTHING it shouldn't: no body-text fields are
 *      read, and "gone" carries no title.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "mcp-handler";
import {
  APP_ONLY_TOOL_META,
  CARD_META_KEY,
  CARD_MIME,
  CARD_TOOLS,
  CARD_TOOL_META,
  ITEM_STATUS_TOOL,
  MAX_PATH_SEGMENTS,
  MAX_TITLE_CHARS,
  NOTE_CARD_HTML,
  NOTE_CARD_RESOURCE_META,
  NOTE_CARD_URI,
  cardPath,
  cardTitle,
  withCardMeta,
  type CardFacts,
} from "@/lib/domain/mcp/cards/note-card";
import { createGardenMcpServer, GARDEN_HANDLER_OPTIONS } from "@/lib/domain/mcp/server";
import { OPEN_URL_LABEL, ok, refuse, withOpenUrl } from "@/lib/domain/mcp/results";

const ROOT = process.env.MCP_APPS_ROOT || process.cwd();

let failures = 0;
function check(pass: boolean, label: string): void {
  if (!pass) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ID = "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";
const ORIGIN = "https://garden.example";
const FACTS: CardFacts = { id: ID, type: "note", title: "Trip plan", path: ["Travel", "2027"], updatedAt: "2026-12-13T10:00:00.000Z" };

// ── 1 + 2. The card never replaces the link, and adds nothing the model reads ──
const linked = withOpenUrl(ok("Wrote the note.", { id: ID }), ORIGIN, ID);
const carded = withCardMeta(linked, FACTS);
check(JSON.stringify(carded.content) === JSON.stringify(linked.content), "the card leaves `content` exactly as the link layer made it");
check(JSON.stringify(carded.structuredContent) === JSON.stringify(linked.structuredContent), "the card leaves `structuredContent` exactly as the link layer made it");
check(carded.content.some((b) => b.type === "text" && b.text.startsWith(OPEN_URL_LABEL)), "the text link line survives the card (hosts without MCP Apps lose nothing)");
check(typeof carded.structuredContent?.openUrl === "string" && (carded.structuredContent.openUrl as string).endsWith(`/open/${ID}`), "structuredContent.openUrl survives the card");
const model = JSON.stringify({ content: carded.content, structuredContent: carded.structuredContent });
for (const secret of [FACTS.title, "Travel", "2027", FACTS.updatedAt as string]) {
  check(!model.includes(secret), `card-only fact "${secret}" is not in anything the model reads`);
}
check(JSON.stringify((carded._meta as Record<string, unknown>)[CARD_META_KEY]) === JSON.stringify(FACTS), "the card's facts ride in _meta under garden/card");
check(Object.keys((carded._meta as Record<string, unknown>)[CARD_META_KEY] as object).sort().join() === "id,path,title,type,updatedAt", "the card's facts are exactly id, path, title, type, updatedAt (no body text)");
check(withCardMeta(refuse("nope"), FACTS)._meta === undefined, "a refusal gets no card");
const refused = refuse("nope");
check(withCardMeta(refused, FACTS) === refused, "a refusal passes through as the same object");
check(withCardMeta(linked, null) === linked, "no facts (not in reach / not found) passes through as the same object");
const withMeta = { ...ok("x"), _meta: { other: 1 } };
check((withCardMeta(withMeta, FACTS)._meta as Record<string, unknown>).other === 1, "an existing _meta key is kept");
const pristine = ok("x", { a: 1 });
const pristineJson = JSON.stringify(pristine);
withCardMeta(pristine, FACTS);
check(JSON.stringify(pristine) === pristineJson, "withCardMeta does not mutate its input");

// ── 3. The trail is bounded ───────────────────────────────────────────────────
check(JSON.stringify(cardPath(["Parent", "Mid", "Top"], false)) === JSON.stringify(["Top", "Mid", "Parent"]), "the trail reads outermost first, nearest parent last");
check(JSON.stringify(cardPath(["a", "b", "c", "d"], true)) === JSON.stringify(["…", "c", "b", "a"]), `a trail past ${MAX_PATH_SEGMENTS} keeps the nearest ${MAX_PATH_SEGMENTS} behind an ellipsis`);
check(JSON.stringify(cardPath(["a"], true)) === JSON.stringify(["…", "a"]), "a trail the database cut shows an ellipsis even when short");
check(JSON.stringify(cardPath(["a", "  ", null, undefined, "b"], false)) === JSON.stringify(["b", "a"]), "blank and missing ancestors are dropped");
check(JSON.stringify(cardPath([], false)) === "[]", "no ancestors, no trail");
check(cardTitle("   ") === "Untitled" && cardTitle(null) === "Untitled" && cardTitle(42) === "Untitled", "a missing title reads Untitled");
const long = cardTitle("x".repeat(MAX_TITLE_CHARS * 3));
check(long.length === MAX_TITLE_CHARS && long.endsWith("…"), "an absurd title is capped with an ellipsis");
check(cardTitle("  Trip  ") === "Trip", "titles are trimmed");

// ── constants ────────────────────────────────────────────────────────────────
check(/^ui:\/\/garden\/[a-z0-9-]+\.v\d+\.html$/.test(NOTE_CARD_URI), `the card's URI is a versioned ui:// resource (${NOTE_CARD_URI})`);
check(CARD_MIME === "text/html;profile=mcp-app", "the card's MIME type is the MCP Apps profile");
check(ITEM_STATUS_TOOL === "garden_item_status", "the status helper's name is the one the card calls");
check(JSON.stringify(CARD_TOOLS) === JSON.stringify(["garden_read", "garden_write_note", "garden_create_folder", "garden_upload_file"]), "exactly four tools get the card");
check(JSON.stringify(APP_ONLY_TOOL_META) === JSON.stringify({ ui: { visibility: ["app"] } }), "the helper is app-only");
check(CARD_TOOL_META.ui.resourceUri === NOTE_CARD_URI, "a card tool's _meta points at the card's URI");
const csp = NOTE_CARD_RESOURCE_META.ui.csp;
for (const key of ["connectDomains", "resourceDomains", "frameDomains", "baseUriDomains"] as const) {
  check(Array.isArray(csp[key]) && csp[key].length === 0, `the card's CSP declares ${key} and leaves it empty`);
}
check(NOTE_CARD_RESOURCE_META.ui.prefersBorder === true, "the card asks for a border");

// ── 4 + 5. The view is a locked box with the spec's handshake ──────────────────
const html = stripComments(NOTE_CARD_HTML);
const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
check(script.length > 500, "the view has its script inline");
let compiles = true;
try {
  new Script(script); // parse only; never run
} catch {
  compiles = false;
}
check(compiles, "the view's script is valid JavaScript");
for (const banned of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "importScripts", "XMLHttpRequest", "fetch(", "WebSocket", "sendBeacon", "EventSource", "localStorage", "document.cookie"]) {
  check(!script.includes(banned), `the view never uses ${banned}`);
}
check(!/https?:\/\//i.test(html), "the view names no external URL");
check(!/<script[^>]*\ssrc=|<link\b|<iframe\b|<img[^>]*\ssrc=|<form\b/i.test(html), "the view loads no script, stylesheet, frame, image or form");
check(!/@import|url\(/i.test(style), "the view's CSS fetches nothing");
check(/event\.source\s*!==\s*window\.parent/.test(script), "every host message is checked against window.parent");
check(/textContent/.test(script), "text goes in through textContent");
check(!/\bresult\.content\b/.test(script), "the view never reads the tool's content blocks");
check(/protocol\s*!==\s*"https:"/.test(script) && /protocol\s*!==\s*"http:"/.test(script) && /indexOf\("\/open\/"\)\s*!==\s*0/.test(script), "the open link must be http(s) and a /open/ path of this garden");
check(/rel="noopener noreferrer"/.test(html), "the plain link opens with noopener noreferrer");
check(/"ui\/initialize"/.test(script) && /appCapabilities/.test(script) && /clientInfo/.test(script), "ui/initialize carries both appCapabilities and clientInfo");
check(/"ui\/notifications\/initialized"/.test(script), "the view announces ui/notifications/initialized");
check(/"ui\/notifications\/tool-result"/.test(script), "the view listens for ui/notifications/tool-result");
check(/"ui\/notifications\/host-context-changed"/.test(script), "the view follows host context (theme)");
check(/"ui\/open-link"/.test(script), "Open goes through ui/open-link when the host offers it");
check(/hostCaps\.openLinks/.test(script) && /hostCaps\.serverTools/.test(script), "optional host features are used only when the host declared them");
check(/"ui\/notifications\/size-changed"/.test(script) && /ResizeObserver/.test(script), "the view reports its size");
check(/"ui\/resource-teardown"/.test(script) && /result:\s*\{\}/.test(script), "the teardown request is answered with an empty result");
check(/"garden_item_status"/.test(script), "the view asks the garden what is true now");
check(/\^--\[a-z0-9-\]\+\$/.test(script), "only CSS variable names are applied from the host");
check(!/var\(--[a-z-]+,(?!\s*(?:light-dark\(|system-ui|\d+px))/.test(style), "every host colour variable falls back to a light-dark() pair, so the card reads in either theme");
check((style.match(/light-dark\(/g) ?? []).length >= 8, "the view carries its own light/dark pairs");
check(/role="status"/.test(html) && /aria-live="polite"/.test(html), "status text is announced politely");
check(/:focus-visible/.test(style), "the Open link shows keyboard focus");

// ── 6. The server says so, in both protocol eras ─────────────────────────────
const handler = createMcpHandler(createGardenMcpServer, GARDEN_HANDLER_OPTIONS);
const inProcess: typeof fetch = (input, init) => handler(new Request(input as string, init));

async function inspect(label: string, options?: ConstructorParameters<typeof Client>[1]) {
  const client = new Client({ name: "mcp-apps-check", version: "0" }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL("http://localhost:3015/api/mcp"), { fetch: inProcess }));
  const tools = (await client.listTools()).tools;
  const withCard = tools.filter((t) => (t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri !== undefined).map((t) => t.name);
  check(JSON.stringify([...withCard].sort()) === JSON.stringify([...CARD_TOOLS].sort()), `${label}: exactly the four card tools link to a card (got ${withCard.join(", ")})`);
  for (const t of tools.filter((x) => (CARD_TOOLS as readonly string[]).includes(x.name))) {
    check((t._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri === NOTE_CARD_URI, `${label}: ${t.name} links to ${NOTE_CARD_URI}`);
  }
  const status = tools.find((t) => t.name === ITEM_STATUS_TOOL);
  check(!!status, `${label}: the status helper is registered`);
  check(JSON.stringify((status?._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility) === JSON.stringify(["app"]), `${label}: the status helper is visible to the app only`);
  check(status?.annotations?.readOnlyHint === true, `${label}: the status helper is read-only`);
  check(JSON.stringify((status?.inputSchema as { required?: string[] } | undefined)?.required) === JSON.stringify(["id"]), `${label}: the status helper takes just an id`);

  const listed = (await client.listResources()).resources;
  const uiResources = listed.filter((r) => r.uri.startsWith("ui://"));
  check(uiResources.some((r) => r.uri === NOTE_CARD_URI && r.mimeType === CARD_MIME), `${label}: the card is listed with the MCP Apps MIME type`);
  for (const r of uiResources) check(/\.v\d+\.html$/.test(r.uri), `${label}: ${r.uri} is versioned`);

  const read = await client.readResource({ uri: NOTE_CARD_URI });
  const content = read.contents[0] as { uri: string; mimeType?: string; text?: string; _meta?: { ui?: { csp?: Record<string, unknown>; prefersBorder?: boolean } } };
  check(content?.mimeType === CARD_MIME, `${label}: reading the card returns ${CARD_MIME}`);
  check(content?.text === NOTE_CARD_HTML, `${label}: reading the card returns the view this gate inspected`);
  for (const key of ["connectDomains", "resourceDomains", "frameDomains", "baseUriDomains"]) {
    const list = content?._meta?.ui?.csp?.[key];
    check(Array.isArray(list) && list.length === 0, `${label}: the served card declares an empty ${key}`);
  }
  check(content?._meta?.ui?.prefersBorder === true, `${label}: the served card asks for a border`);
  await client.close();
}

// ── 7. Static checks on the server code ──────────────────────────────────────
const server = stripComments(read("lib/domain/mcp/server.ts"));
function block(name: string): string {
  const at = server.indexOf(`"${name}",`);
  const next = server.indexOf("server.register", at + 1);
  return server.slice(at, next === -1 ? undefined : next);
}
for (const tool of CARD_TOOLS) {
  const b = block(tool);
  check(/_meta: CARD_TOOL_META/.test(b), `${tool} links to the card`);
  check(/withCardSession\(/.test(b), `${tool} adds the card through withCardSession`);
}
check((server.match(/_meta: CARD_TOOL_META/g) ?? []).length === CARD_TOOLS.length, "no other tool links to the card");
const wrapper = /function withCardSession[\s\S]*?\n}\n/.exec(server)?.[0] ?? "";
check(/withOpenUrl\(result, s\.principal\.origin, itemId\)/.test(wrapper), "withCardSession adds the link first");
check(/withCardMeta\(linked,/.test(wrapper), "withCardSession then adds the card to the linked result");
check(/cardFacts\(s\.scope, itemId\)/.test(wrapper), "the card's facts are read through the token's scope");
check(/_meta: APP_ONLY_TOOL_META/.test(block("garden_item_status")) && /annotations: READ/.test(block("garden_item_status")), "the status helper is app-only and read-only where it's registered");
check(/registerResource\(\s*"note-card",\s*NOTE_CARD_URI/.test(server), "the card resource is registered at its versioned URI");

const cardTs = stripComments(read("lib/domain/mcp/tools/card.ts"));
for (const bodyField of ["tiptapJson", "searchText", "code:", "fileSize", "description:", "rowCount"]) {
  check(!cardTs.includes(bodyField), `the card's query never reads ${bodyField}`);
}
check(/nodeInScope\(id\)/.test(cardTs), "the card's facts are only for items in the token's reach");
const goneReturns = cardTs.match(/state: "gone"[^)]*\)/g) ?? [];
check(goneReturns.length >= 2 && goneReturns.every((r) => !/title|path/.test(r)), "\"gone\" never carries a title or trail");
check(/scope\.nodeInScope\(trashed\.parentId\)/.test(cardTs) && /scope\.wholeGarden/.test(cardTs), "a trashed item is reported only when its place was in reach");

async function main() {
  await inspect("2025-era");
  try {
    await inspect("2026-07-28", { versionNegotiation: { mode: { pin: "2026-07-28" } } });
  } catch (error) {
    check(false, `the 2026-07-28 client inspects the card (${(error as Error).message.slice(0, 120)})`);
  }
  if (failures > 0) {
    console.error(`\nmcp:apps:check — ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("mcp:apps:check — the card keeps the link, keeps its facts out of the model's context, runs locked down, and both protocol eras advertise it");
  process.exit(0);
}

main().catch((error) => {
  console.error("mcp:apps:check crashed:", error);
  process.exit(1);
});
