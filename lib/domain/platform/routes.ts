/**
 * Platform marketing routes (thinketh.is) — which paths the proxy rewrites
 * into `app/platform/*`, and which superseded paths it redirects.
 *
 * Why a rewrite instead of top-level `app/<page>` routes: a top-level route
 * beats the tenant catch-all `app/(public)/[...path]` on EVERY host, so
 * `app/about` would replace davidvalentine.org/about (the personal About
 * page), and `yourname.thinketh.is/pricing` would show Thinketh pricing
 * instead of the tenant's page. The marketing pages live under `/platform`
 * and only the platform apex reaches them. THINKETH-REBRAND-PLAN.md has the
 * full story; `pnpm platform:routes:check` pins it.
 *
 * Pure (no Next imports) so the proxy and the check script share it.
 */

/** Pages served on the platform apex, rewritten to `/platform<path>`. */
export const PLATFORM_PAGES = [
  "/about",
  "/models",
  "/pricing",
  "/contact",
  "/docs",
  "/as-a-man-thinketh",
  "/privacy",
  "/terms",
  "/status",
  "/help",
  "/guides",
  "/community",
] as const;

/** Superseded NoteTrellis pages → their Thinketh home (301, apex only). */
export const PLATFORM_REDIRECTS: Readonly<Record<string, string>> = {
  "/features": "/#contents",
  "/notes-system": "/about",
};

/** The internal prefix the rewrites target. Never reachable directly. */
export const PLATFORM_INTERNAL_PREFIX = "/platform";

export interface PlatformRouteDecision {
  /** Rewrite the request to this internal path. */
  rewrite?: string;
  /** Redirect (301) to this path. */
  redirect?: string;
  /** Refuse: a direct hit on the internal prefix. */
  notFound?: boolean;
}

function stripTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export function isPlatformInternalPath(pathname: string): boolean {
  return pathname === PLATFORM_INTERNAL_PREFIX || pathname.startsWith(`${PLATFORM_INTERNAL_PREFIX}/`);
}

/**
 * Decide what the proxy does with a request. `host` must already be
 * normalized (lowercase, no port); `platformDomain` likewise. Returns null to
 * pass the request through untouched.
 */
export function decidePlatformRoute(
  host: string | null,
  pathname: string,
  platformDomain: string | undefined,
): PlatformRouteDecision | null {
  // The internal prefix is never a public URL, on any host.
  if (isPlatformInternalPath(pathname)) return { notFound: true };
  if (!platformDomain || host !== platformDomain) return null;

  const path = stripTrailingSlash(pathname);
  const redirect = PLATFORM_REDIRECTS[path];
  if (redirect) return { redirect };
  if ((PLATFORM_PAGES as readonly string[]).includes(path)) {
    return { rewrite: `${PLATFORM_INTERNAL_PREFIX}${path}` };
  }
  return null;
}
