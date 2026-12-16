/**
 * The garden's "open this item" link (MCP-APPS-PLAN §1.1, D2, D15).
 *
 * `https://<app>/open/<uuid>` is the ONE link the garden hands out for opening an
 * item: in MCP results, note cards, approvals and notifications. The launcher page
 * (app/open/[id]/page.tsx) tries the desktop app first through the custom scheme
 * and falls back to the web workspace. The scheme is an implementation detail: it
 * is unverified (any app can register it), undocumented through ChatGPT's
 * `openExternal`, and dead on a machine without the app; `https` works everywhere.
 *
 * The launcher is the default for a person who chose "Ask each time". Someone who
 * chose the app or the browser gets that link DIRECTLY from MCP results
 * (`digitalgarden://open/<uuid>` or `/open/<uuid>/web`), with the other offered
 * beside it, so the model can present either deliberately (results.ts `openLinkSet`).
 *
 * Rules pinned by `pnpm open-link:check`:
 *   - the id is a UUID, lowercased, and travels in the PATH (ChatGPT mobile strips
 *     query parameters from links it opens);
 *   - nothing here takes a URL from outside, so the launcher cannot redirect off-origin;
 *   - the scheme matches the desktop shell's `URL_SCHEME`.
 *
 * Pure: no server imports, so the gate, the launcher and MCP tools all share it.
 */

/** The desktop shell's URL scheme (desktop/src/main/deep-links.ts `URL_SCHEME`). */
export const DESKTOP_URL_SCHEME = "digitalgarden";

export const OPEN_LINK_PREFIX = "/open/";

/** Added to a launcher path for the link that goes straight to the web workspace. */
export const BROWSER_LINK_SUFFIX = "/web";

const CONTENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id as the garden stores it (lowercase UUID), or null for anything else. */
export function normalizeContentId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return CONTENT_UUID.test(id) ? id.toLowerCase() : null;
}

/** `/open/<uuid>`. Throws on a non-UUID: callers hold ids from the database. */
export function openLinkPath(contentId: string): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`openLinkPath: not a content id: ${String(contentId).slice(0, 40)}`);
  return `${OPEN_LINK_PREFIX}${id}`;
}

/** Absolute launcher URL on `baseUrl` (an origin such as `https://thinketh.is`). */
export function openLinkUrl(baseUrl: string, contentId: string): string {
  return new URL(openLinkPath(contentId), baseUrl).toString();
}

/**
 * `https://<app>/open/<uuid>/web`: straight to the web workspace, never the app.
 * Server-redirected (app/open/[id]/web/route.ts), so it works where a launcher
 * script would not run, and the id still travels in the PATH.
 */
export function browserOpenLinkUrl(baseUrl: string, contentId: string): string {
  return new URL(`${openLinkPath(contentId)}${BROWSER_LINK_SUFFIX}`, baseUrl).toString();
}

/** `digitalgarden://open/<uuid>`: what the launcher hands the desktop app. */
export function desktopOpenLink(contentId: string): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`desktopOpenLink: not a content id: ${String(contentId).slice(0, 40)}`);
  return `${DESKTOP_URL_SCHEME}://open/${id}`;
}

/** The web workspace URL path that opens the item (`/content?content=<uuid>`). */
export function workspacePathFor(contentId: string): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`workspacePathFor: not a content id: ${String(contentId).slice(0, 40)}`);
  return `/content?content=${id}`;
}
