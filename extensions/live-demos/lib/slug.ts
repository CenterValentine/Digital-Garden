/**
 * Live Demo addresses: `<prefix>-<suffix>.<LIVE_DEMOS_ORIGIN>`.
 *
 * A slug is ONE DNS label, because the demo origin's wildcard certificate
 * covers exactly one level (`*.notetrellis.com`). The random suffix (D6) makes
 * demo addresses unguessable from a client's name alone.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:host:check`.
 */

/** DNS caps a label at 63 octets. */
export const MAX_DEMO_SLUG_LENGTH = 63;
export const DEMO_SUFFIX_LENGTH = 4;
const PREFIX_MAX = MAX_DEMO_SLUG_LENGTH - DEMO_SUFFIX_LENGTH - 1;

/** Labels the demo host keeps for itself or that would read as infrastructure. */
const RESERVED_SLUGS = new Set([
  "www", "api", "app", "admin", "mail", "smtp", "ftp", "ns1", "ns2",
  "dg", "draft", "preview", "static", "assets", "cdn", "status", "docs",
]);

/**
 * `draft-<token>` labels address unpublished drafts (§4.5 of the plan), so no
 * real demo may start with the prefix — or a slug could shadow a token host.
 */
export const DRAFT_LABEL_PREFIX = "draft-";

// No 0/o/1/l/i: suffixes get read aloud and typed from screenshots.
const SUFFIX_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";

/** "Acme — Support Portal!" → "acme-support-portal". Empty when nothing usable remains. */
export function slugifyDemoPrefix(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PREFIX_MAX)
    .replace(/-+$/g, "");
}

/** A random suffix from an unambiguous alphabet. `random` is injectable for tests. */
export function randomDemoSuffix(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < DEMO_SUFFIX_LENGTH; i += 1) {
    out += SUFFIX_ALPHABET[Math.floor(random() * SUFFIX_ALPHABET.length)];
  }
  return out;
}

export function buildDemoSlug(prefix: string, suffix: string | null): string {
  const clean = slugifyDemoPrefix(prefix) || "demo";
  return suffix ? `${clean}-${suffix}` : clean;
}

export interface DemoSlugCheck {
  valid: boolean;
  reason?: string;
}

/** Is `slug` usable as a demo's address label? */
export function checkDemoSlug(slug: string): DemoSlugCheck {
  if (!slug) return { valid: false, reason: "The address is empty." };
  if (slug.length > MAX_DEMO_SLUG_LENGTH) {
    return { valid: false, reason: `The address is longer than ${MAX_DEMO_SLUG_LENGTH} characters.` };
  }
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    return { valid: false, reason: "Use lowercase letters, numbers and hyphens, starting and ending with a letter or number." };
  }
  if (slug.includes("--")) {
    // `xn--` is punycode, and `--` in general reads as a mistake.
    return { valid: false, reason: "The address can't contain two hyphens in a row." };
  }
  if (slug.startsWith(DRAFT_LABEL_PREFIX)) {
    return { valid: false, reason: `Addresses can't start with "${DRAFT_LABEL_PREFIX}"; that's reserved for draft previews.` };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return { valid: false, reason: `"${slug}" is reserved.` };
  }
  return { valid: true };
}
