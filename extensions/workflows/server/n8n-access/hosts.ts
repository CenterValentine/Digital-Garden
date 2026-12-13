/**
 * Which n8n host belongs to which garden domain. Pure: no env, no Prisma.
 *
 * Owner rule (2026-12-12): davidvalentine.org AND thinketh.is both work for
 * everything. Browser sessions are per domain, and n8n is only framable when it
 * is on the SAME SITE as the garden page around it, so the n8n host must follow
 * the page's own domain:
 *
 *   garden on thinketh.is          -> n8n.thinketh.is
 *   garden on davidvalentine.org   -> n8n.davidvalentine.org
 *
 * Never read a single fixed "n8n URL" for anything a browser touches. Server to
 * server calls (callbacks, the n8n REST client) may use one host.
 *
 * The Cloudflare Worker keeps its own copy of this list (it cannot import app
 * code); `pnpm n8n:gate:check` fails if the two drift.
 */

export const GARDEN_APEXES = ["thinketh.is", "davidvalentine.org"] as const;
export type GardenApex = (typeof GARDEN_APEXES)[number];

export const N8N_HOST_LABEL = "n8n";

/** Lowercase, no port, no trailing dot. */
export function normalizeHost(host: string | null | undefined): string {
  if (!host) return "";
  return host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

/**
 * The garden apex a host belongs to (`app.thinketh.is` and `thinketh.is` both
 * give `thinketh.is`), or null for localhost, previews and anything else.
 */
export function gardenApexOf(host: string | null | undefined): GardenApex | null {
  const h = normalizeHost(host);
  for (const apex of GARDEN_APEXES) {
    if (h === apex || h.endsWith(`.${apex}`)) return apex;
  }
  return null;
}

/** `n8n.<apex>` for a garden host, or null when the host is not a garden domain. */
export function n8nHostForGardenHost(host: string | null | undefined): string | null {
  const apex = gardenApexOf(host);
  return apex ? `${N8N_HOST_LABEL}.${apex}` : null;
}

/** `https://n8n.<apex>` for a garden host, or null. */
export function n8nOriginForGardenHost(host: string | null | undefined): string | null {
  const n8nHost = n8nHostForGardenHost(host);
  return n8nHost ? `https://${n8nHost}` : null;
}

/** True only for exactly `n8n.<apex>` of a garden domain. */
export function isN8nHost(host: string | null | undefined): boolean {
  const h = normalizeHost(host);
  return GARDEN_APEXES.some((apex) => h === `${N8N_HOST_LABEL}.${apex}`);
}

/** Where an n8n host sends people back to sign in: its own garden apex, same domain. */
export function gardenOriginForN8nHost(host: string | null | undefined): string | null {
  const h = normalizeHost(host);
  for (const apex of GARDEN_APEXES) {
    if (h === `${N8N_HOST_LABEL}.${apex}`) return `https://${apex}`;
  }
  return null;
}
