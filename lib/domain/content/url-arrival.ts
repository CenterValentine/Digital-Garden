/**
 * URL arrival — "was this page load opened from a link?"
 *
 * The content route writes its own state into the URL (`?content=`, `?tabs=` …,
 * content-store.ts) on every selection, so "the URL carries content" alone
 * cannot tell a shared link from the user's own reload. The browser can: the
 * document's navigation type is `navigate` for a typed/bookmarked/clicked URL,
 * and `reload` / `back_forward` for the app restoring its own state. A load the
 * app started itself (same-origin referrer) is excluded the same way.
 *
 * Pure on purpose (no `window`, no React) so `pnpm left-panel:arrival:check`
 * pins it. The one impure read — `getUrlArrivalSnapshot` — evaluates ONCE at
 * module load, before any effect can rewrite the URL, and never changes for the
 * life of the document.
 */

/**
 * Every query param `MainPanelWorkspace`'s URL-restore effect opens content
 * from. `workspace` alone is deliberately absent: it opens no content (that
 * effect returns early for it), so it is not "content opened from a URL".
 */
export const URL_CONTENT_PARAMS = [
  "content",
  "tabs",
  "tabs_secondary",
  "tabs_top_left",
  "tabs_top_right",
  "tabs_bottom_left",
  "tabs_bottom_right",
] as const;

/** An id the restore effect would actually open (it drops `temp-*` placeholders). */
function hasRealId(value: string): boolean {
  return value
    .split(",")
    .map((part) => part.trim())
    .some((part) => part.length > 0 && !part.startsWith("temp-"));
}

/** True when the query string names at least one content id to open. */
export function urlCarriesContent(search: string): boolean {
  const params = new URLSearchParams(search);
  return URL_CONTENT_PARAMS.some((name) => {
    const value = params.get(name);
    return value !== null && hasRealId(value);
  });
}

/**
 * The page that led here is this app. A same-origin referrer means the app (or
 * a redirect it started) loaded its own URL — `location.replace` in
 * `/desktop/today`, a `location.href` assignment, a same-site link — which is
 * the app restoring state, not a link someone opened. A typed/pasted/bookmarked
 * URL has NO referrer, Electron's `loadURL` (desktop deep links) sends none, and
 * a link from mail, chat or another site carries a foreign one: all three still
 * count as arrivals. An unparseable referrer is treated as foreign.
 */
export function isSameOriginReferrer(
  referrer: string | null | undefined,
  ownOrigin: string | null | undefined,
): boolean {
  if (!referrer || !ownOrigin) return false;
  try {
    return new URL(referrer).origin === ownOrigin;
  } catch {
    return false;
  }
}

/**
 * A fresh load of a URL that names content, from outside the app: typed, pasted,
 * bookmarked or clicked (`navigate`, or a `prerender`ed one). A `reload` or
 * `back_forward` is the app restoring what the user already had, and so is a
 * load the app started itself (same-origin referrer) — their layout stands.
 */
export function classifyUrlArrival(
  navigationType: string | null | undefined,
  search: string,
  referrer?: string | null,
  ownOrigin?: string | null,
): boolean {
  if (navigationType !== "navigate" && navigationType !== "prerender") return false;
  if (isSameOriginReferrer(referrer, ownOrigin)) return false;
  return urlCarriesContent(search);
}

function readNavigationType(): string | null {
  const entry = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  return entry?.type ?? null;
}

const URL_ARRIVAL: boolean =
  typeof window !== "undefined" && typeof performance !== "undefined"
    ? classifyUrlArrival(
        readNavigationType(),
        window.location.search,
        document.referrer,
        window.location.origin,
      )
    : false;

/** `useSyncExternalStore` snapshot: constant per document, `false` on the server. */
export function getUrlArrivalSnapshot(): boolean {
  return URL_ARRIVAL;
}
