/**
 * Which window a `digitalgarden://open/<id>[/<workspace>]` link opens in (owner
 * ask, 2026-12-17): content for a workspace that a window already shows opens THERE,
 * in place; content for a workspace no window shows opens a NEW window on it. That
 * keeps related work together without forbidding two windows on one workspace (you
 * can still open one yourself); only the automatic choice avoids duplicates.
 *
 * Pure: no Electron, no DOM, so `pnpm desktop:routing:check` runs every branch,
 * and the gate pins the URLs it builds against the web's own link builder
 * (lib/domain/content/open-link.ts), which this package cannot import.
 *
 * The workspace reference is what the link carries: a workspace (or workbench)
 * UUID, or `main`. A link that names none means Main. A file opened from Finder
 * carries no reference at all and goes wherever the person already is (`undefined`).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAIN_REF = "main";
/** The marker of a LINK as opposed to a restore (lib/domain/workspaces/deep-link-layout.ts). */
export const LINK_MARKER_PARAM = "arrange";

/** A workspace reference as a link carries it, normalized; null when it is neither a UUID nor `main`. */
export function normalizeWorkspaceRef(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const ref = raw.trim().toLowerCase();
  if (ref === MAIN_REF) return MAIN_REF;
  return UUID.test(ref) ? ref : null;
}

export interface OpenTarget {
  contentId: string;
  /**
   * `main` or a workspace id: open there. `undefined`: no preference (a Finder
   * file; the window the person is in). A link that named none, or a name that
   * cannot be read, is `main`.
   */
  workspace: string | undefined;
}

/**
 * `digitalgarden://open/<id>` (Main) or `…/<id>/<workspace>`. Anything else (other
 * verbs, non-UUIDs, other schemes, extra segments) is refused rather than guessed at.
 */
export function parseOpenLink(raw: string): OpenTarget | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "digitalgarden:" || url.hostname !== "open") return null;
  const [id, workspace, ...extra] = url.pathname.replace(/^\/+/, "").split("/");
  if (!id || !UUID.test(id) || extra.length > 0) return null;
  if (workspace === undefined || workspace === "") return { contentId: id.toLowerCase(), workspace: MAIN_REF };
  const ref = normalizeWorkspaceRef(workspace);
  // A workspace segment that is not a reference is a malformed link: refuse it
  // whole rather than silently opening in Main.
  return ref ? { contentId: id.toLowerCase(), workspace: ref } : null;
}

/** What one window says it is showing (`web:active-workspace`). */
export interface WindowWorkspace {
  windowId: number;
  workspaceId: string;
  isMain: boolean;
  /** The window that has focus. */
  focused: boolean;
}

export type RouteDecision =
  /** A window already shows it: hand the item to that window's page. */
  | { kind: "in-place"; windowId: number }
  /** No window has reported yet (a cold launch is still loading): load the link into the existing window. */
  | { kind: "load-existing" }
  /** Windows are showing other workspaces: this one gets its own window. */
  | { kind: "new-window" };

/**
 * Where to open `target` given the windows that have reported a workspace.
 * A window matches `main` by its `isMain`, any other reference by its id (a
 * workbench is addressed by its own id). Among several matches the focused one wins.
 */
export function routeOpen(target: OpenTarget, windows: readonly WindowWorkspace[]): RouteDecision {
  if (windows.length === 0) return { kind: "load-existing" };
  const wanted = target.workspace?.toLowerCase();
  const matches =
    wanted === undefined
      ? windows
      : windows.filter((w) => (wanted === MAIN_REF ? w.isMain : w.workspaceId.toLowerCase() === wanted));
  const chosen = matches.find((w) => w.focused) ?? matches[0];
  return chosen ? { kind: "in-place", windowId: chosen.windowId } : { kind: "new-window" };
}

/**
 * The path+query that opens `contentId` in the web workspace. With a workspace
 * reference it names it and carries the link marker; without one (a Finder file)
 * it is the plain `/content?content=<id>` a restore-safe open has always been.
 * MUST equal `workspacePathFor` in lib/domain/content/open-link.ts (the gate pins it).
 */
export function contentPath(contentId: string, workspace: string | undefined): string {
  if (workspace === undefined) return `/content?content=${contentId}`;
  return `/content?content=${contentId}&workspace=${workspace}&${LINK_MARKER_PARAM}=1`;
}
