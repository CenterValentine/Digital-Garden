import type { Metadata } from "next";

/**
 * How a published site is branded (THINKETH-REBRAND-PLAN.md R7, D1).
 *
 * A published site is named for itself — its tab titles and `og:site_name`
 * carry the tenant's display name, never "thinketh". The "Grown in thinketh"
 * colophon appears only where the site lives on thinketh's own address: a
 * free `yourname.thinketh.is` subdomain or a `thinketh.is/u/yourname` path.
 * Custom domains (davidvalentine.org) stay unbranded. On thinketh's addresses
 * the site's owner can switch the credit off (Settings → Sites & Domains); it is
 * on until they do. Pure — no Prisma, no headers.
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

/** One site's entry in the owner's `siteAppearance` setting. */
export interface SiteLook {
  credit?: boolean;
  themeSwitch?: boolean;
}

/** The owner's switch for one site. Only an explicit "off" hides the credit. */
export function siteShowsCredit(look: SiteLook | undefined): boolean {
  return look?.credit !== false;
}

/** Published pages follow the visitor's device; the button is there only if the owner asks. */
export function siteOffersThemeSwitch(look: SiteLook | undefined): boolean {
  return look?.themeSwitch === true;
}
