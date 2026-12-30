/**
 * The frame around every published page: a site's home, its sections and its
 * articles, on the site's own address and under /u/<site>. What belongs to the
 * whole site (light/dark, the credit, the page script) goes here once.
 *
 * `public-route` is what hides the app's own menu bar (globals.css).
 */
import type { CSSProperties, ReactNode } from "react";
import { headers } from "next/headers";
import { normalizeHost, rendersSitePages, type ResolvedTenant } from "@/lib/domain/tenancy";
import { showsThinkethColophon, siteOffersThemeSwitch, siteShowsCredit, siteTheme } from "@/lib/domain/platform/site-brand";
import { themeCss } from "@/lib/domain/publishing/themes/css";
import { SITE_LOGO, SiteBand } from "./band/SiteBand";
import { readSiteLook } from "@/lib/domain/platform/site-look";
import { siteThemeKey, siteThemeScript } from "@/lib/features/theme/site-theme";
import { MermaidHydrate } from "./MermaidHydrate";
import { PublicPageScript } from "./PublicPageScript";
import { PublicThemeToggle } from "./PublicThemeToggle";
import { SiteTheme } from "./SiteTheme";
import { ThinkethColophon } from "./ThinkethColophon";

export async function PublishedFrame({
  site,
  viaSubpath,
  children,
}: {
  /** Null when no site answers to this address. */
  site: ResolvedTenant | null;
  viaSubpath: boolean;
  children: ReactNode;
}) {
  const headerList = await headers();
  // Per-request nonce from the proxy, which also sends the page's policy.
  const nonce = headerList.get("x-nonce") ?? undefined;
  const look = site ? await readSiteLook(site) : undefined;

  const credit =
    showsThinkethColophon({
      host: normalizeHost(headerList.get("host")),
      viaSubpath,
      platformDomain: process.env.PLATFORM_DOMAIN?.trim().toLowerCase(),
    }) && siteShowsCredit(look);

  // The personal site's own header has its own Day/Night button.
  const ownsTheme = !viaSubpath && site !== null && rendersSitePages(site);
  const themeKey = site && siteOffersThemeSwitch(look) ? siteThemeKey(site.tenantId) : null;

  const theme = siteTheme(look);
  // The personal site has a design of its own: it takes a theme's colors and
  // fonts only once its owner picks one.
  const colored = !ownsTheme || look?.theme !== undefined;
  const css = colored ? themeCss(theme) : "";
  // The personal site's pages carry their own header.
  const band = !ownsTheme && site !== null;

  return (
    <div
      className="public-route min-h-screen"
      data-pub-theme={theme.id}
      data-pub-colors={colored ? "" : undefined}
      data-pub-band={band ? "site" : "none"}
      style={{ "--site-logo": `url(${SITE_LOGO})`, "--site-logo-ratio": "1" } as CSSProperties}
    >
      {css ? <style nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: css }} /> : null}
      {ownsTheme ? null : (
        <>
          {/* The browser clears the nonce attribute, so hydration sees a difference. */}
          <script
            nonce={nonce}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: siteThemeScript(themeKey) }}
          />
          <SiteTheme storageKey={themeKey} />
        </>
      )}
      {site && band ? <SiteBand site={site} look={look} basePath={viaSubpath ? `/u/${site.slug}` : ""} /> : null}
      {children}
      {credit ? <ThinkethColophon /> : null}
      {!ownsTheme && themeKey ? <PublicThemeToggle storageKey={themeKey} /> : null}
      <MermaidHydrate />
      <PublicPageScript nonce={nonce} />
    </div>
  );
}
