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
 * WHICH WORKSPACE. A link may name the workspace (or workbench) the item belongs
 * in, so related content stays together: `/open/<id>/w/<workspace>` and
 * `digitalgarden://open/<id>/<workspace>`. The segment is a workspace UUID or the
 * word `main`; a link that names none means Main. A workspace that no longer
 * exists (or is archived) also means Main: a link never fails over where it opens,
 * because opens are never gated (Workplaces never gate what a user opens).
 *
 * Rules pinned by `pnpm open-link:check`:
 *   - the id is a UUID, lowercased, and travels in the PATH (ChatGPT mobile strips
 *     query parameters from links it opens);
 *   - nothing here takes a URL from outside, so the launcher cannot redirect off-origin;
 *   - the scheme matches the desktop shell's `URL_SCHEME`.
 *
 * Pure: no server imports, so the gate, the launcher and MCP tools all share it.
 */

import { ARRANGE_PARAM } from "@/lib/domain/workspaces/deep-link-layout";

/** The desktop shell's URL scheme (desktop/src/main/deep-links.ts `URL_SCHEME`). */
export const DESKTOP_URL_SCHEME = "digitalgarden";

export const OPEN_LINK_PREFIX = "/open/";

/** Added to a launcher path for the link that goes straight to the web workspace. */
export const BROWSER_LINK_SUFFIX = "/web";

/** The workspace reference that means "the user's Main workspace". */
export const MAIN_WORKSPACE_REF = "main";
/** `/open/<id>/w/<workspace>`: the path segment that names the workspace. */
export const WORKSPACE_SEGMENT = "/w/";

const CONTENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id as the garden stores it (lowercase UUID), or null for anything else. */
export function normalizeContentId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return CONTENT_UUID.test(id) ? id.toLowerCase() : null;
}

/**
 * A workspace reference as a link carries it: a workspace UUID (lowercased) or
 * `main`, else null. NOT an existence check: the page resolves the reference, and
 * one that matches nothing means Main.
 */
export function normalizeWorkspaceRef(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const ref = raw.trim().toLowerCase();
  if (ref === MAIN_WORKSPACE_REF) return MAIN_WORKSPACE_REF;
  return CONTENT_UUID.test(ref) ? ref : null;
}

/** The `/w/<workspace>` tail for a launcher path; empty for Main or none (Main is the default). */
function workspaceSegment(workspace: string | null | undefined, who: string): string {
  if (workspace === undefined || workspace === null) return "";
  const ref = normalizeWorkspaceRef(workspace);
  if (!ref) throw new Error(`${who}: not a workspace reference: ${String(workspace).slice(0, 40)}`);
  return ref === MAIN_WORKSPACE_REF ? "" : `${WORKSPACE_SEGMENT}${ref}`;
}

/** `/open/<uuid>`, or `/open/<uuid>/w/<workspace>`. Throws on a non-UUID: callers hold ids from the database. */
export function openLinkPath(contentId: string, workspace?: string | null): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`openLinkPath: not a content id: ${String(contentId).slice(0, 40)}`);
  return `${OPEN_LINK_PREFIX}${id}${workspaceSegment(workspace, "openLinkPath")}`;
}

/** Absolute launcher URL on `baseUrl` (an origin such as `https://thinketh.is`). */
export function openLinkUrl(baseUrl: string, contentId: string, workspace?: string | null): string {
  return new URL(openLinkPath(contentId, workspace), baseUrl).toString();
}

/**
 * `https://<app>/open/<uuid>/web`: straight to the web workspace, never the app.
 * Server-redirected (app/open/[id]/web/route.ts), so it works where a launcher
 * script would not run, and the id still travels in the PATH.
 */
export function browserOpenLinkUrl(baseUrl: string, contentId: string, workspace?: string | null): string {
  return new URL(`${openLinkPath(contentId, workspace)}${BROWSER_LINK_SUFFIX}`, baseUrl).toString();
}

/** `digitalgarden://open/<uuid>[/<workspace>]`: what the launcher hands the desktop app. */
export function desktopOpenLink(contentId: string, workspace?: string | null): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`desktopOpenLink: not a content id: ${String(contentId).slice(0, 40)}`);
  const segment = workspaceSegment(workspace, "desktopOpenLink");
  return `${DESKTOP_URL_SCHEME}://open/${id}${segment ? `/${segment.slice(WORKSPACE_SEGMENT.length)}` : ""}`;
}

/**
 * The web workspace URL that opens the item IN a workspace
 * (`/content?content=<uuid>&workspace=<ref>&arrange=1`). `workspace` is a UUID or
 * `main` and defaults to Main.
 *
 * `arrange=1` is the marker of a LINK as opposed to a RESTORE. The app writes its
 * own `workspace=`, `content=`, `layout=` and `tabs_*` into the address bar on
 * every change, so an address carrying them is indistinguishable from the app's
 * own saved state; the saved workspace wins over it, correctly. Only a parameter
 * the app never writes can say "this address was handed to you" (see
 * lib/domain/workspaces/deep-link-layout.ts). The page strips it once consumed.
 */
export function workspacePathFor(contentId: string, workspace?: string | null): string {
  const id = normalizeContentId(contentId);
  if (!id) throw new Error(`workspacePathFor: not a content id: ${String(contentId).slice(0, 40)}`);
  const ref = workspace === undefined || workspace === null ? MAIN_WORKSPACE_REF : normalizeWorkspaceRef(workspace);
  if (!ref) throw new Error(`workspacePathFor: not a workspace reference: ${String(workspace).slice(0, 40)}`);
  return `/content?content=${id}&workspace=${ref}&${ARRANGE_PARAM}=1`;
}
