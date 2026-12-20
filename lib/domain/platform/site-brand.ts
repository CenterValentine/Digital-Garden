import type { Metadata } from "next";

/**
 * How a published site is branded (THINKETH-REBRAND-PLAN.md R7, D1).
 *
 * A published site is named for itself — its tab titles and `og:site_name`
 * carry the tenant's display name, never "thinketh". The "Grown in thinketh"
 * colophon appears only where the site lives on thinketh's own address: a
 * free `yourname.thinketh.is` subdomain or a `thinketh.is/u/yourname` path.
 * Custom domains (davidvalentine.org) stay unbranded; a per-site switch for
 * them comes with billing. Pure — no Prisma, no headers.
 */

export function tenantSiteMetadata(displayName: string): Metadata {
  return {
    title: { default: displayName, template: `%s · ${displayName}` },
    applicationName: displayName,
    openGraph: { siteName: displayName, type: "website" },
  };
}

export function showsThinkethColophon({
  host,
  viaSubpath,
  platformDomain,
}: {
  /** Normalized request host (lowercase, no port). */
  host: string | null;
  /** Rendered through `/u/<slug>` on the platform host. */
  viaSubpath: boolean;
  platformDomain: string | null | undefined;
}): boolean {
  if (!platformDomain) return false; // self-hosted: no thinketh brand at all
  if (viaSubpath) return host === platformDomain;
  return !!host && host.endsWith(`.${platformDomain}`) && host !== `www.${platformDomain}`;
}
