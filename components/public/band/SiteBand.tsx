/**
 * The space across the top of every page: logo and name linking home, then the
 * site's sections (PUBLISHED-THEMES-PLAN §3). Each theme arranges it in CSS.
 */
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { loadSiteLinks, homeHref } from "@/lib/domain/publishing/site-nav";
import type { SiteLook } from "@/lib/domain/platform/site-brand";
import { SiteLinks } from "./SiteLinks";

/** The starting logo, until the owner can upload one. */
export const SITE_LOGO = tree.src;

export async function SiteBand({
  site,
  look,
  basePath,
}: {
  site: { tenantId: string; displayName: string };
  look: SiteLook | undefined;
  basePath: string;
}) {
  const [home, links] = await Promise.all([
    homeHref(site.tenantId, look, basePath),
    loadSiteLinks(site.tenantId, basePath),
  ]);
  const label = `${site.displayName}, home`;

  return (
    <header className="pub-band" data-few={links.length <= 2 ? "" : undefined}>
      {/* A plain anchor: home may be another site. */}
      <a className="pub-home" href={home} title={label} aria-label={label}>
        <span className="pub-seal">
          <Image src={tree} alt="" width={38} height={38} />
        </span>
        <span className="pub-home-name">{site.displayName}</span>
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
    </header>
  );
}
