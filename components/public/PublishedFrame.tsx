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

  return (
    <div className="public-route min-h-screen bg-white text-gray-900 dark:bg-[#0a0a0a] dark:text-white">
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
      {children}
      {credit ? <ThinkethColophon /> : null}
      {!ownsTheme && themeKey ? <PublicThemeToggle storageKey={themeKey} /> : null}
      <MermaidHydrate />
      <PublicPageScript nonce={nonce} />
    </div>
  );
}
