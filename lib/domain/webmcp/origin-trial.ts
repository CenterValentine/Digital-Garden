/**
 * Chrome's WebMCP origin trial needs a token per origin, in the page's HTML
 * (MCP-APPS-PLAN §7). The garden is served from more than one origin
 * (davidvalentine.org and thinketh.is), and Chrome ignores a token that does not
 * belong to the page's origin, so the setting holds several, separated by
 * whitespace or commas, and the page lists them all.
 *
 * A token is public by nature (it is in every page's source), so this is a plain
 * server setting, not a secret. Unset means no tag at all.
 */

/** Real tokens are a few hundred base64 characters; this only keeps a typo from filling a page. */
export const MAX_TOKENS = 6;
export const MAX_TOKEN_CHARS = 2_000;

/** The usable tokens in the setting, in order, without duplicates. */
export function originTrialTokens(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    // Base64 plus the padding and URL-safe characters a token is made of. Anything
    // else is a paste error, and must not reach an HTML attribute.
    if (!part || part.length > MAX_TOKEN_CHARS || !/^[A-Za-z0-9+/_=-]+$/.test(part)) continue;
    seen.add(part);
    if (seen.size >= MAX_TOKENS) break;
  }
  return [...seen];
}
