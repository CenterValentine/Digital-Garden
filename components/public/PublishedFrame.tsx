/**
 * The frame around every published page: a site's home, its sections and its
 * articles, on the site's own address and under /u/<site>. What belongs to the
 * whole site (light/dark, the credit, the page script) goes here once.
 *
 * `public-route` is what hides the app's own menu bar (globals.css).
 */
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { normalizeHost, rendersSitePages, type ResolvedTenant } from "@/lib/domain/tenancy";
import { showsThinkethColophon, siteOffersThemeSwitch, siteShowsCredit } from "@/lib/domain/platform/site-brand";
import { loadPageDesign } from "@/lib/domain/publishing/themes/server/design";
import { SITE_LOGO, SiteBand } from "./band/SiteBand";
import { siteThemeKey, siteThemeScript } from "@/lib/features/theme/site-theme";
import { MermaidHydrate } from "./MermaidHydrate";
import { PublicPageScript } from "./PublicPageScript";
import { PublicThemeToggle } from "./PublicThemeToggle";
import { SiteTheme } from "./SiteTheme";
import { ThinkethColophon } from "./ThinkethColophon";

export async function PublishedFrame({
  site,
  viaSubpath,
  preview,
  children,
}: {
  /** Null when no site answers to this address. */
  site: ResolvedTenant | null;
  viaSubpath: boolean;
  /** A draft being looked at through its preview link. */
  preview?: { themeId?: string; themeName: string; basePath: string };
  children: ReactNode;
}) {
  const headerList = await headers();
  // Per-request nonce from the proxy, which also sends the page's policy.
  const nonce = headerList.get("x-nonce") ?? undefined;
  const design = site ? await loadPageDesign(site.tenantId, site.ownerId, preview?.themeId) : null;
  const look = design?.look;

  const credit =
    showsThinkethColophon({
      host: normalizeHost(headerList.get("host")),
      viaSubpath,
      platformDomain: process.env.PLATFORM_DOMAIN?.trim().toLowerCase(),
    }) && siteShowsCredit(look);

  // The personal site's own header has its own Day/Night button.
  const ownsTheme = !preview && !viaSubpath && site !== null && rendersSitePages(site);
  const themeKey = site && siteOffersThemeSwitch(look) ? siteThemeKey(site.tenantId) : null;

  // The personal site has a design of its own: it takes a theme's colors and
  // fonts only once its owner picks one.
  const colored = !ownsTheme || (design?.chosen ?? false);
  const css = `.public-route{--site-logo:url(${SITE_LOGO});--site-logo-ratio:1}` + (colored && design ? design.css : "");
  // The personal site's pages carry their own header.
  const band = !ownsTheme && site !== null;
  const basePath = preview?.basePath ?? (viaSubpath && site ? `/u/${site.slug}` : "");
  const own = colored ? design : null;
  const switchInBand = band && !!design?.bandHtml.includes("<site-theme-switch");

  return (
    <div
      className="public-route min-h-screen"
      data-pub-theme={design?.themeId ?? "classic"}
      data-pub-colors={colored ? "" : undefined}
      data-pub-band={band ? "site" : "none"}
      data-pub-arrangement={own && own.arrangement !== "theme" ? own.arrangement : undefined}
      data-pub-sticky={own?.sticky ? "" : undefined}
      data-pub-art={own && (own.layers || own.backgroundDocument) ? "" : undefined}
    >
      <style nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: css }} />
      {own?.backgroundDocument ? (
        // Sealed: no scripts, no clicks, no way to reach the page.
        <iframe className="pub-backdrop" sandbox="" srcDoc={own.backgroundDocument} aria-hidden="true" tabIndex={-1} title="Background" />
      ) : null}
      {own?.layers
        ? Array.from({ length: own.layers }, (_, i) => <div key={i} className={`pub-layer pub-layer-${i}`} aria-hidden="true" />)
        : null}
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
      {site && band && design ? <SiteBand site={site} design={design} basePath={basePath} themeKey={themeKey} /> : null}
      {children}
      {credit ? <ThinkethColophon /> : null}
      {!ownsTheme && themeKey && !switchInBand ? <PublicThemeToggle storageKey={themeKey} /> : null}
      <MermaidHydrate />
      <PublicPageScript nonce={nonce} />
    </div>
  );
}
