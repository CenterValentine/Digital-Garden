/**
 * The Content Security Policy of published pages: the second line of defense
 * behind published-html-sanitizer.ts. A script the page didn't put there
 * itself doesn't run, even if it gets into the HTML.
 *
 * REPORT-ONLY for now: browsers report what they would block to
 * /api/csp-report and block nothing. Enforce by renaming HEADER once those
 * reports are quiet; PUBLISHED-THEMES-PLAN.md phase 4 waits for that.
 *
 * Pure (no Next imports) so the proxy and `pnpm publishing:safety:check` share it.
 */

export const PUBLISHED_POLICY_HEADER = "Content-Security-Policy-Report-Only";

export const CSP_REPORT_PATH = "/api/csp-report";

/**
 * Top-level routes that belong to the app or the platform. Everything else is
 * a published page. The check compares this with the folders in `app/`, so a
 * new app route can't be mistaken for a published one.
 */
export const APP_ROUTES: ReadonlySet<string> = new Set([
  ".well-known", "admin", "api", "approve", "content", "demo", "demo-host", "design-system",
  "desktop", "editor", "embed", "extension-overlay", "f", "forgot-password", "help", "inbox",
  "layout", "llms.txt", "mobile", "n8n", "oauth", "open", "platform", "preview", "reset-password",
  "robots.txt", "settings", "share", "shared", "sign-in", "sign-up", "sitemap.xml", "test",
  "theme-media", "third-party-showcase",
]);

export function isPublishedPage(pathname: string): boolean {
  const first = pathname.split("/")[1] ?? "";
  // A theme preview is an app route that renders a published page.
  return first === "preview" || !APP_ROUTES.has(first);
}

export function publishedPolicy(nonce: string, { dev = false }: { dev?: boolean } = {}): string {
  return [
    "default-src 'self'",
    // strict-dynamic: only scripts carrying the nonce, and what they load. Not
    // 'self', because uploaded files are served from this same address.
    `script-src 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Articles may show images and videos from other sites.
    "img-src 'self' https: data: blob:",
    "media-src 'self' https: blob:",
    "frame-src 'self' https:",
    "font-src 'self' data:",
    // Newsletter forms post to an address the author chose.
    `connect-src 'self' https:${dev ? " ws: http:" : ""}`,
    "form-action 'self' https:",
    "object-src 'none'",
    "base-uri 'none'",
    `report-uri ${CSP_REPORT_PATH}`,
  ].join("; ");
}
