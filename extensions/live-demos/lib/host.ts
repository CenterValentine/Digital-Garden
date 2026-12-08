/**
 * Which requests belong to the demo host, and where they go.
 *
 * SECURITY: Live Demos run AI-written JavaScript. That code must never run
 * on DG's own origin, where it would act with the owner's session. Two rules
 * keep the two apart, and `proxy.ts` applies both before it does anything
 * else (it lets `/api/*`, `/_next/*` and image paths through early, so a later
 * branch would be too late):
 *
 * 1. EVERY request on a demo host is rewritten into the demo-host route.
 *    Nothing on `*.<origin>` can reach a DG page or API.
 * 2. The demo-host route is unreachable on every OTHER host, or
 *    `davidvalentine.org/demo-host/...` would serve a demo's scripts on DG's
 *    origin. The route handler re-checks the Host header as well.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:host:check`.
 */

import { checkDemoSlug, DRAFT_LABEL_PREFIX } from "./slug";

/** Internal route every demo-host request is rewritten to. */
export const DEMO_HOST_ROUTE = "/demo-host";

/** Draft tokens: lowercase base32-ish, long enough to be unguessable (§4.5). */
export const DRAFT_TOKEN_PATTERN = /^[a-z2-7]{26}$/;

/**
 * - `none`: not a demo host, so DG handles the request as usual.
 * - `apex`: the origin itself (`notetrellis.com`). In production Vercel
 *   redirects it before the app runs; the app only ever 404s it.
 * - `live`: `<slug>.<origin>`, serving the current release.
 * - `draft`: `draft-<token>.<origin>`, the owner's unpublished files.
 * - `invalid`: under the origin but not a usable label (multi-level, bad
 *   characters). Still a demo host, so it never falls through to DG.
 */
export type DemoHostKind = "none" | "apex" | "live" | "draft" | "invalid";

/** Flat on purpose: tsconfig is not strict, so unions don't narrow (CLAUDE.md). */
export interface DemoHostMatch {
  kind: DemoHostKind;
  slug?: string;
  token?: string;
}

/** Lowercase, no port, no trailing dot. Empty for a missing host. */
export function normalizeDemoHost(host: string | null | undefined): string {
  if (!host) return "";
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/** Normalizes the configured origin (`LIVE_DEMOS_ORIGIN`); empty means the feature is off. */
export function normalizeDemoOrigin(origin: string | null | undefined): string {
  return normalizeDemoHost(origin).replace(/^\*\./, "").replace(/^https?:\/\//, "");
}

export function classifyDemoHost(
  rawHost: string | null | undefined,
  rawOrigin: string | null | undefined,
): DemoHostMatch {
  const origin = normalizeDemoOrigin(rawOrigin);
  const host = normalizeDemoHost(rawHost);
  if (!origin || !host) return { kind: "none" };
  if (host === origin) return { kind: "apex" };
  const suffix = `.${origin}`;
  if (!host.endsWith(suffix)) return { kind: "none" };

  const label = host.slice(0, -suffix.length);
  if (!label || label.includes(".")) return { kind: "invalid" };

  if (label.startsWith(DRAFT_LABEL_PREFIX)) {
    const token = label.slice(DRAFT_LABEL_PREFIX.length);
    return DRAFT_TOKEN_PATTERN.test(token) ? { kind: "draft", token } : { kind: "invalid" };
  }
  return checkDemoSlug(label).valid ? { kind: "live", slug: label } : { kind: "invalid" };
}

export function isDemoHostKind(match: DemoHostMatch): boolean {
  return match.kind !== "none";
}

/** Is this pathname the internal demo-host route (which non-demo hosts must 404)? */
export function isDemoHostInternalPath(pathname: string): boolean {
  return pathname === DEMO_HOST_ROUTE || pathname.startsWith(`${DEMO_HOST_ROUTE}/`);
}

/** `/img/logo.png` → `/demo-host/img/logo.png`. */
export function demoHostRewritePath(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${DEMO_HOST_ROUTE}${path}`;
}

/**
 * The site path a request asks for, as stored in a release manifest:
 * no leading slash, decoded, `index.html` for directories. Null when the path
 * is unusable (traversal, encoded slashes, NUL), which is always a 404.
 */
export function siteFilePathFromRequest(pathname: string): string | null {
  let path = pathname;
  if (isDemoHostInternalPath(path)) path = path.slice(DEMO_HOST_ROUTE.length);
  let decoded: string;
  try {
    // Decode per segment so an encoded "/" (%2F) can't split a name into a path.
    const segments = path.split("/").map((segment) => decodeURIComponent(segment));
    if (segments.some((segment) => segment.includes("/") || segment.includes("\0"))) return null;
    if (segments.some((segment) => segment === ".." || segment === ".")) return null;
    decoded = segments.filter(Boolean).join("/");
  } catch {
    return null;
  }
  if (decoded === "" || path.endsWith("/")) {
    return decoded ? `${decoded}/index.html` : "index.html";
  }
  return decoded;
}

/**
 * Which manifest path answers `requested`: the exact file, a directory's
 * index, `about` → `about.html`, then (for extension-less paths only) the
 * root `index.html`, so client-side routers in mocks keep working on reload.
 */
export function resolveSitePath(requested: string, has: (path: string) => boolean): string | null {
  if (has(requested)) return requested;
  const hasExtension = /\.[a-z0-9]{1,8}$/i.test(requested);
  if (!hasExtension) {
    const asDir = `${requested.replace(/\/index\.html$/, "")}/index.html`;
    if (has(asDir)) return asDir;
    if (has(`${requested}.html`)) return `${requested}.html`;
    if (has("index.html")) return "index.html";
  }
  return null;
}

/** The URL a demo is served at, for links in the UI. */
export function demoUrl(slug: string, origin: string, secure = true): string {
  return `${secure ? "https" : "http"}://${slug}.${normalizeDemoOrigin(origin)}`;
}
