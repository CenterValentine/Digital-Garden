/**
 * The note card (MCP-APPS-PLAN §2): the small "View" a chat host renders in
 * place of a bare link when a garden tool names ONE item. It shows what the
 * item is, where it lives, when it last changed, and one button that opens it.
 *
 * Pure: no server imports, so `pnpm mcp:apps:check` can load this file and run
 * the same functions the live server runs.
 *
 * Three rules this file exists to keep (each is pinned by mcp:apps:check):
 *
 *  1. The card is an ENHANCEMENT. Every card tool still returns the text line
 *     and `structuredContent.openUrl` that `withOpenUrl` adds, so a host with no
 *     MCP Apps support loses nothing.
 *  2. Card-only facts ride in `_meta`, never `structuredContent`. The model
 *     reads `structuredContent`; `_meta` goes to the View alone. What the model
 *     reads is the user's money (product principle 3).
 *  3. The View is a locked box: no `innerHTML`, no network, no external URLs,
 *     every host message checked against `window.parent`. Its CSP is declared
 *     empty on purpose — it needs nothing from outside.
 *
 * Why a hand-written ~100-line postMessage bridge and not
 * `@modelcontextprotocol/ext-apps`: the resource has to be ONE self-contained
 * HTML string, and bundling the SDK into that needs a build step this repo
 * does not have. The bridge speaks four messages of the spec (initialize,
 * tool-result, open-link, size-changed) and nothing else.
 */

/** Versioned so a changed card is a new URI, never a silently different old one. */
export const NOTE_CARD_URI = "ui://garden/note-card.v1.html";

/** The MCP Apps profile hosts look for. */
export const CARD_MIME = "text/html;profile=mcp-app";

/** The tools whose result names ONE item and so gets the card. */
export const CARD_TOOLS = ["garden_read", "garden_write_note", "garden_create_folder", "garden_upload_file"] as const;

/** The card's own read-only helper: `visibility: ["app"]` keeps it off the model's tool list. */
export const ITEM_STATUS_TOOL = "garden_item_status";

/** Where card-only facts live in a tool result's `_meta`. */
export const CARD_META_KEY = "garden/card";

/** `_meta` on a card tool: where its View lives. */
export const CARD_TOOL_META = { ui: { resourceUri: NOTE_CARD_URI } } as const;

/** `_meta` on the helper tool: callable by the View, hidden from the model. */
export const APP_ONLY_TOOL_META = { ui: { visibility: ["app"] } } as const;

/**
 * `_meta` on the resource's contents. Every CSP list is declared and empty:
 * the card connects nowhere, loads nothing and frames nothing. An omitted csp
 * means the same to a conforming host; saying it out loud lets the gate pin it.
 */
export const NOTE_CARD_RESOURCE_META = {
  ui: {
    csp: { connectDomains: [] as string[], resourceDomains: [] as string[], frameDomains: [] as string[], baseUriDomains: [] as string[] },
    prefersBorder: true,
  },
} as const;

/** What the card shows. Never body text: a card is a pointer, not a copy. */
export interface CardFacts {
  id: string;
  type: string;
  title: string;
  /** Ancestor titles, outermost first; the nearest parent last. */
  path: string[];
  /** ISO time the content last changed, or null when unknown. */
  updatedAt: string | null;
}

interface PlainResult {
  content: unknown[];
  isError?: boolean;
  _meta?: Record<string, unknown>;
  [key: string]: unknown;
}

function isPlain(result: unknown): result is PlainResult {
  return !!result && typeof result === "object" && Array.isArray((result as PlainResult).content);
}

/**
 * Attach the card's facts to a tool result. Adds `_meta` and touches nothing
 * else: `content` and `structuredContent` come back exactly as given (rule 2).
 * Errors, input requests and a missing item pass through untouched.
 */
export function withCardMeta<R>(result: R, facts: CardFacts | null): R {
  if (!facts || !isPlain(result) || result.isError) return result;
  return { ...result, _meta: { ...(result._meta ?? {}), [CARD_META_KEY]: facts } } as R;
}

/** Longest breadcrumb the card shows; deeper trails collapse to "… / parent". */
export const MAX_PATH_SEGMENTS = 3;

/** Titles come from the database; cap them so one absurd title can't bloat the card. */
export const MAX_TITLE_CHARS = 200;

export function cardTitle(raw: unknown): string {
  const t = typeof raw === "string" ? raw.trim() : "";
  if (!t) return "Untitled";
  return t.length > MAX_TITLE_CHARS ? `${t.slice(0, MAX_TITLE_CHARS - 1)}…` : t;
}

/** Ancestors → the trail the card prints, nearest parent last, capped. */
export function cardPath(ancestorsNearestFirst: ReadonlyArray<string | null | undefined>, truncated: boolean): string[] {
  const titles = ancestorsNearestFirst.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map(cardTitle);
  const kept = titles.slice(0, MAX_PATH_SEGMENTS).reverse();
  return truncated || titles.length > MAX_PATH_SEGMENTS ? ["…", ...kept] : kept;
}

/**
 * The View. One file, no build step. Embedded JS uses no backticks and no
 * template placeholders, so it survives being a template string.
 */
export const NOTE_CARD_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Garden item</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; }
  body {
    font-family: var(--font-sans, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 14px; line-height: 1.4;
    color: var(--color-text-primary, light-dark(#1f1f1f, #ececec));
  }
  #card { display: block; padding: 12px; }
  #card[hidden] { display: none; }
  .row { display: flex; align-items: center; gap: 12px; }
  .icon {
    flex: none; width: 36px; height: 36px; border-radius: var(--border-radius-md, 8px);
    display: grid; place-items: center;
    background: var(--color-background-secondary, light-dark(#f0f0ee, #2b2b2b));
    color: var(--color-text-secondary, light-dark(#555, #b5b5b5));
  }
  .icon svg { width: 20px; height: 20px; display: none; }
  .icon svg.on { display: block; }
  .text { flex: 1; min-width: 0; }
  .title { margin: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { margin: 2px 0 0; font-size: 12px; color: var(--color-text-secondary, light-dark(#5c5c5c, #b0b0b0)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .open {
    flex: none; padding: 7px 12px; border-radius: var(--border-radius-md, 8px);
    border: 1px solid var(--color-border-primary, light-dark(#c9c9c6, #4a4a4a));
    color: inherit; text-decoration: none; font-weight: 600; font-size: 13px; cursor: pointer;
    background: var(--color-background-primary, light-dark(#ffffff, #1f1f1f));
  }
  .open:hover { background: var(--color-background-secondary, light-dark(#f0f0ee, #2b2b2b)); }
  .open:focus-visible { outline: 2px solid var(--color-ring-primary, light-dark(#1a56db, #7aa7ff)); outline-offset: 2px; }
  .open[aria-disabled="true"] { opacity: 0.5; cursor: default; pointer-events: none; }
  .note { margin: 8px 0 0; font-size: 12px; color: var(--color-text-secondary, light-dark(#5c5c5c, #b0b0b0)); }
  .note[hidden] { display: none; }
</style>
</head>
<body>
<main id="card" hidden role="group" aria-label="Garden item">
  <div class="row">
    <span class="icon" aria-hidden="true">
      <svg data-type="note" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/></svg>
      <svg data-type="folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
      <svg data-type="database" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>
      <svg data-type="other" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>
    </span>
    <div class="text">
      <p class="title" id="title"></p>
      <p class="meta" id="where"></p>
      <p class="meta" id="when"></p>
    </div>
    <a class="open" id="open" href="#" target="_blank" rel="noopener noreferrer">Open</a>
  </div>
  <p class="note" id="note" role="status" aria-live="polite" hidden></p>
</main>
<script>
(function () {
  "use strict";
  var PROTOCOL = "2026-01-26";
  var CARD_KEY = "garden/card";
  var nextId = 1;
  var pending = {};
  var hostCaps = {};
  var itemId = null;
  var openUrl = null;
  var trashed = false;

  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    });
  }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }

  function el(id) { return document.getElementById(id); }

  // Only a link to this garden's own launcher is ever followed.
  function safeOpenUrl(value) {
    if (typeof value !== "string") return null;
    var u;
    try { u = new URL(value); } catch (e) { return null; }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.pathname.indexOf("/open/") !== 0) return null;
    return u.href;
  }

  function setNote(text) {
    var note = el("note");
    note.textContent = text || "";
    note.hidden = !text;
  }

  function showIcon(type) {
    var known = type === "note" || type === "folder" || type === "database" ? type : "other";
    var icons = document.querySelectorAll(".icon svg");
    for (var i = 0; i < icons.length; i++) {
      icons[i].className.baseVal = icons[i].getAttribute("data-type") === known ? "on" : "";
    }
  }

  function formatWhen(iso) {
    if (typeof iso !== "string") return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    try {
      return "Edited " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(d);
    } catch (e) { return "Edited " + d.toISOString(); }
  }

  function render(facts) {
    el("title").textContent = facts.title || "Untitled";
    var path = Array.isArray(facts.path) ? facts.path.filter(function (p) { return typeof p === "string"; }) : [];
    el("where").textContent = path.length ? "In " + path.join(" / ") : "";
    el("where").hidden = !path.length;
    el("when").textContent = formatWhen(facts.updatedAt);
    el("when").hidden = !el("when").textContent;
    showIcon(facts.type);
    var open = el("open");
    var blocked = trashed || !openUrl;
    open.setAttribute("aria-disabled", blocked ? "true" : "false");
    if (blocked) { open.removeAttribute("href"); } else { open.setAttribute("href", openUrl); }
    el("card").hidden = false;
  }

  var shown = { title: "", path: [], type: "other", updatedAt: null };

  function onResult(result) {
    if (!result || typeof result !== "object") return;
    var meta = result._meta && result._meta[CARD_KEY];
    var sc = result.structuredContent && typeof result.structuredContent === "object" ? result.structuredContent : {};
    var facts = meta && typeof meta === "object" ? meta : {};
    itemId = typeof facts.id === "string" ? facts.id : typeof sc.id === "string" ? sc.id : null;
    openUrl = safeOpenUrl(sc.openUrl);
    shown = {
      title: typeof facts.title === "string" ? facts.title : typeof sc.title === "string" ? sc.title : "Untitled",
      path: facts.path,
      type: typeof facts.type === "string" ? facts.type : typeof sc.type === "string" ? sc.type : "other",
      updatedAt: typeof facts.updatedAt === "string" ? facts.updatedAt : typeof sc.updatedAt === "string" ? sc.updatedAt : null
    };
    if (!openUrl && !itemId) return;
    render(shown);
    refreshStatus();
  }

  // The card can sit in a chat for days. Ask the garden what is true NOW.
  function refreshStatus() {
    if (!itemId || !hostCaps.serverTools) return;
    request("tools/call", { name: "garden_item_status", arguments: { id: itemId } }).then(function (res) {
      var s = res && res.structuredContent;
      if (!s || typeof s !== "object") return;
      if (s.state === "trashed") {
        trashed = true;
        if (typeof s.title === "string") shown.title = s.title;
        render(shown);
        setNote("This item is in the trash.");
      } else if (s.state === "gone") {
        trashed = true;
        render(shown);
        setNote("This item is no longer available.");
      } else if (s.state === "ok") {
        trashed = false;
        if (typeof s.title === "string") shown.title = s.title;
        if (Array.isArray(s.path)) shown.path = s.path;
        render(shown);
        setNote("");
      }
    }, function () { /* offline or refused: the card stays as it was drawn */ });
  }

  function applyContext(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    if (ctx.theme === "dark" || ctx.theme === "light") document.documentElement.style.colorScheme = ctx.theme;
    var vars = ctx.styles && ctx.styles.variables;
    if (!vars || typeof vars !== "object") return;
    Object.keys(vars).forEach(function (name) {
      var value = vars[name];
      if (!/^--[a-z0-9-]+$/.test(name) || typeof value !== "string" || value.length > 200 || value.indexOf("url(") !== -1) return;
      document.documentElement.style.setProperty(name, value);
    });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.method === undefined && msg.id !== undefined) {
      var waiting = pending[msg.id];
      if (!waiting) return;
      delete pending[msg.id];
      if (msg.error) waiting.reject(msg.error); else waiting.resolve(msg.result);
      return;
    }
    if (msg.method === "ui/notifications/tool-result") onResult(msg.params);
    else if (msg.method === "ui/notifications/host-context-changed") applyContext(msg.params);
    else if (msg.method === "ui/notifications/tool-cancelled") setNote("This request was cancelled.");
    else if (msg.method === "ui/resource-teardown") {
      if (watcher) watcher.disconnect();
      if (msg.id !== undefined) post({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });

  el("open").addEventListener("click", function (event) {
    if (trashed || !openUrl) { event.preventDefault(); return; }
    // A host that offers ui/open-link opens it its own way; otherwise the plain link works.
    if (!hostCaps.openLinks) return;
    event.preventDefault();
    request("ui/open-link", { url: openUrl }).then(null, function () {
      window.open(openUrl, "_blank", "noopener,noreferrer");
    });
  });

  var watcher = null;
  if (typeof ResizeObserver === "function") {
    watcher = new ResizeObserver(function () {
      var box = document.body.getBoundingClientRect();
      notify("ui/notifications/size-changed", { width: Math.ceil(box.width), height: Math.ceil(box.height) });
    });
    watcher.observe(document.body);
  }

  request("ui/initialize", {
    protocolVersion: PROTOCOL,
    appCapabilities: {},
    clientInfo: { name: "garden-note-card", version: "1" }
  }).then(function (res) {
    hostCaps = (res && res.hostCapabilities) || {};
    applyContext(res && res.hostContext);
    notify("ui/notifications/initialized");
  }, function () { /* no host handshake: nothing to draw */ });
})();
</script>
</body>
</html>
`;
