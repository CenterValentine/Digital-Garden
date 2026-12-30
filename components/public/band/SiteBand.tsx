/**
 * The space across the top of every page: logo and name linking home, then the
 * site's links (PUBLISHED-THEMES-PLAN §3). Each theme arranges it in CSS, or
 * the author designs their own in HTML.
 */
import { headers } from "next/headers";
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { homeHref, loadCrumbsForPath, loadSiteLinks } from "@/lib/domain/publishing/site-nav";
import { fillBand } from "@/lib/domain/publishing/themes/band-html";
import type { PageDesign } from "@/lib/domain/publishing/themes/server/design";
import { BandClient } from "./BandClient";
import { SiteLinks } from "./SiteLinks";

/** The starting logo, until the owner uploads one. */
export const SITE_LOGO = tree.src;

export async function SiteBand({
  site,
  design,
  basePath,
  themeKey,
}: {
  site: { tenantId: string; displayName: string };
  design: PageDesign;
  basePath: string;
  /** Set when the site offers a light/dark button. */
  themeKey: string | null;
}) {
  if (design.arrangement === "none" && !design.bandHtml) return null;
  const [home, links] = await Promise.all([
    homeHref(site.tenantId, design.look, basePath),
    loadSiteLinks(site.tenantId, basePath, design.brand.links),
  ]);
  const label = `${site.displayName}, home`;

  if (design.bandHtml) {
    const requested = (await headers()).get("x-pathname") ?? "/";
    const relative = basePath && requested.startsWith(basePath) ? requested.slice(basePath.length) || "/" : requested;
    const crumbs = design.bandHtml.includes("<site-breadcrumbs")
      ? await loadCrumbsForPath(site.tenantId, design.look, relative, basePath)
      : [];
    const html = fillBand(design.bandHtml, {
      name: site.displayName,
      home,
      logo: design.logo.light ?? SITE_LOGO,
      logoDark: design.logo.dark,
      links,
      crumbs,
      path: requested,
      themeSwitch: themeKey !== null,
    });
    return (
      <>
        <header className="pub-band-custom" dangerouslySetInnerHTML={{ __html: html }} />
        <BandClient themeKey={themeKey} />
      </>
    );
  }

  const { light, dark } = design.logo;
  return (
    <header className="pub-band" data-few={links.length <= 2 ? "" : undefined}>
      {/* A plain anchor: home may be another site. */}
      <a className="pub-home" href={home} title={label} aria-label={label}>
        {light ? (
          <span className="pub-own-logo">
            {/* Served from this address; next/image would re-encode an SVG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={light} alt="" className={dark ? "pub-logo pub-only-light" : "pub-logo"} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {dark ? <img src={dark} alt="" className="pub-logo pub-only-dark" /> : null}
          </span>
        ) : (
          <span className="pub-seal">
            <Image src={tree} alt="" width={38} height={38} />
          </span>
        )}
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
