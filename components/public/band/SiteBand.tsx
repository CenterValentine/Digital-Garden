/**
 * The space across the top of every page: logo and name linking home, then the
 * site's sections (PUBLISHED-THEMES-PLAN §3).
 */
import { loadSiteLinks, homeHref } from "@/lib/domain/publishing/site-nav";
import type { BandArrangement } from "@/lib/domain/publishing/themes/types";
import type { SiteLook } from "@/lib/domain/platform/site-brand";
import { SiteLinks } from "./SiteLinks";

/** The starting logo, until the owner can upload one. */
export const SITE_LOGO = "/images/thinketh/mark.svg";

export async function SiteBand({
  site,
  look,
  basePath,
  arrangement,
}: {
  site: { tenantId: string; displayName: string };
  look: SiteLook | undefined;
  basePath: string;
  arrangement: Exclude<BandArrangement, "none">;
}) {
  const [home, links] = await Promise.all([
    homeHref(site.tenantId, look, basePath),
    loadSiteLinks(site.tenantId, basePath),
  ]);
  const label = `${site.displayName}, home`;

  const band = (
    <div
      className={arrangement === "masthead" ? "pub-band pub-band--masthead" : "pub-band"}
      data-few={links.length <= 2 ? "" : undefined}
    >
      {/* A plain anchor: home may be another site. */}
      <a className="pub-home" href={home} title={label} aria-label={label}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a 28px vector mark */}
        <img src={SITE_LOGO} alt="" />
        <span>{site.displayName}</span>
      </a>
      {links.length > 0 ? (
        <>
          <SiteLinks links={links} />
          {/* Folds the links on a narrow screen, with no script needed. */}
          <details className="pub-menu">
            <summary>Menu</summary>
            <SiteLinks links={links} />
          </details>
        </>
      ) : null}
    </div>
  );
  return <header className={arrangement === "bar" ? "pub-band-bar" : undefined}>{band}</header>;
}
