/**
 * Where to send someone after they sign in (or up): a path on THIS site, never
 * another one. One predicate for every copy that used to exist (sign-in page,
 * sign-up page, the Google OAuth start route).
 *
 * The old check (starts with "/", not "//") let `/\evil.example` through:
 * browsers treat "\" as "/" in http(s) URLs, so that is `//evil.example`, a
 * different host. Tabs and newlines are stripped by the URL parser too
 * (`/\t/evil.example`). So the answer is decided by parsing against a dummy
 * origin and checking the origin didn't change, not by string prefixes.
 *
 * Pure and client-safe (no server imports): the sign-in page imports this file
 * directly, not the auth barrel.
 */

const DEFAULT_AFTER_AUTH = "/content";
const PROBE_ORIGIN = "https://same-site.invalid";

export function safeRedirectPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/")) return DEFAULT_AFTER_AUTH;
  let parsed: URL;
  try {
    parsed = new URL(value, PROBE_ORIGIN);
  } catch {
    return DEFAULT_AFTER_AUTH;
  }
  if (parsed.origin !== PROBE_ORIGIN) return DEFAULT_AFTER_AUTH;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}
