/**
 * A POST that acts for the signed-in person must come from the app's own page.
 * The SameSite cookie isn't enough: published sites sit on subdomains, which
 * the browser counts as the same site and sends the session cookie from.
 *
 * Browsers say where a request came from (`sec-fetch-site`), and can't send
 * JSON to another origin without a preflight that nothing here answers. Both
 * are checked, so a browser that omits the first is still stopped.
 */
export function foreignPostRefusal(headers: Headers): 403 | 415 | null {
  const from = headers.get("sec-fetch-site");
  if (from && from !== "same-origin" && from !== "none") return 403;
  if (!(headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return 415;
  return null;
}
