import type { Metadata } from "next";
import { STARTING_THEMES } from "@/lib/domain/publishing/themes/starting";
import type { SiteParts } from "@/lib/domain/publishing/themes/parts";
import type { PublishedTheme, ThemeId } from "@/lib/domain/publishing/themes/types";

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
  /** The starting theme its pages wear. */
  theme?: ThemeId;
  home?: SiteHome;
  /** The line under the site's name on its front page. Empty shows none. */
  tagline?: string;
  /** Which parts each kind of page has, in order. */
  parts?: SiteParts;
}

/**
 * Where "home" goes on a published site. The owner's choice, never assumed to
 * be thinketh. A section or article is kept by id, so renaming it keeps the
 * link; if it is gone, home is the front page again.
 */
export interface SiteHome {
  kind: "front" | "section" | "item" | "url";
  id?: string;
  url?: string;
}

export function siteTheme(look: SiteLook | undefined): PublishedTheme {
  return STARTING_THEMES[look?.theme ?? "classic"] ?? STARTING_THEMES.classic;
}

/** The owner's switch for one site. Only an explicit "off" hides the credit. */
export function siteShowsCredit(look: SiteLook | undefined): boolean {
  return look?.credit !== false;
}

/** Published pages follow the visitor's device; the button is there only if the owner asks. */
export function siteOffersThemeSwitch(look: SiteLook | undefined): boolean {
  return look?.themeSwitch === true;
}

export const DEFAULT_TAGLINE = "Published notes, essays, and ideas.";

export function siteTagline(look: SiteLook | undefined): string {
  return look?.tagline ?? DEFAULT_TAGLINE;
}
