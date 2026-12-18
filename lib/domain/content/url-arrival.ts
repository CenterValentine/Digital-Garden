/**
 * URL arrival — "was this page load opened from a link?"
 *
 * The content route writes its own state into the URL (`?content=`, `?tabs=` …,
 * content-store.ts) on every selection, so "the URL carries content" alone
 * cannot tell a shared link from the user's own reload. The browser can: the
 * document's navigation type is `navigate` for a typed/bookmarked/clicked URL,
 * and `reload` / `back_forward` for the app restoring its own state.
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
 * A fresh load of a URL that names content: typed, pasted, bookmarked or
 * clicked (`navigate`, or a `prerender`ed one). A `reload` or `back_forward`
 * is the app restoring what the user already had — their layout stands.
 */
export function classifyUrlArrival(
  navigationType: string | null | undefined,
  search: string,
): boolean {
  if (navigationType !== "navigate" && navigationType !== "prerender") return false;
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
    ? classifyUrlArrival(readNavigationType(), window.location.search)
    : false;

/** `useSyncExternalStore` snapshot: constant per document, `false` on the server. */
export function getUrlArrivalSnapshot(): boolean {
  return URL_ARRIVAL;
}
