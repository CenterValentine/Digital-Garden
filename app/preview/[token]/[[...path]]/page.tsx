/**
 * A draft theme on the real site: /preview/<token>/<path>
 * (PUBLISHED-THEMES-PLAN §8). The owner and their AI look at the same thing.
 *
 * The token is the permission, so no sign-in. It shows only what is already
 * published, in the new design; draft articles are never revealed.
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DefaultTenantIndex } from "@/components/home/DefaultTenantIndex";
import { PublishedFrame } from "@/components/public/PublishedFrame";
import { PublicItemRenderer } from "@/components/public/renderers/PublicItemRenderer";
import { PublicPathListing } from "@/components/public/renderers/PublicPathListing";
import { withPageTrace } from "@/lib/core/logger";
import { readPageNumber } from "@/lib/domain/publishing/site-listing";
import { SAMPLE_ID, SAMPLE_SEGMENT, sampleItem } from "@/lib/domain/publishing/themes/samples";
import { themeByPreviewToken } from "@/lib/domain/publishing/themes/server/store";
import { resolvePublicPage } from "@/lib/domain/tenancy";

/** Never cached, never indexed, and other sites are never told the address. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Theme preview",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ThemePreview({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; path?: string[] }>;
  searchParams: Promise<{ page?: string; now?: string; sample?: string }>;
}) {
  const { token, path = [] } = await params;
  const query = await searchParams;
  const listPage = readPageNumber(query.page);
  // The Design dialog's "before": the same page as your visitors see it today.
  const now = query.now === "1";
  return withPageTrace({ route: "/preview/[token]/[[...path]]" }, async () => {
    const theme = await themeByPreviewToken(token);
    if (!theme) notFound();
    const { tenant } = theme;
    const site = { ...tenant, tenantId: tenant.id };
    const basePath = `/preview/${token}`;
    const previewId = now ? undefined : theme.id;
    const body = await previewBody(site, path, basePath, previewId, listPage, query.sample === "1");

    return (
      <PublishedFrame site={site} viaSubpath preview={{ themeId: previewId, themeName: theme.name, basePath }}>
        {body}
        {/* Outside anything a theme's CSS can reach. */}
        <div className="pub-preview-label" role="status">
          {now ? "Your site as it is now" : `Preview, not live yet: ${theme.name}`}
        </div>
      </PublishedFrame>
    );
  });
}

async function previewBody(
  site: { tenantId: string; id: string; ownerId: string; slug: string; displayName: string; isPersonal: boolean },
  path: string[],
  basePath: string,
  previewThemeId: string | undefined,
  listPage: number,
  sample: boolean,
) {
  // Stand-ins for a site that has no section or article to show yet.
  if (path[0] === SAMPLE_SEGMENT) {
    if (path[1] === "article") {
      return <PublicItemRenderer item={sampleItem(site.tenantId, site.ownerId)} sectionPath="" basePath={basePath} previewThemeId={previewThemeId} />;
    }
    const section = {
      id: SAMPLE_ID,
      ownerId: site.ownerId,
      tenantId: site.tenantId,
      parentId: null,
      title: "A sample section",
      description: "What this part of the site collects.",
      fullPath: `/${SAMPLE_SEGMENT}`,
    };
    return <PublicPathListing publicPath={section} basePath={basePath} previewThemeId={previewThemeId} sample />;
  }
  if (path.length === 0) {
    return <DefaultTenantIndex tenant={site} basePath={basePath} page={listPage} previewThemeId={previewThemeId} />;
  }
  const page = await resolvePublicPage(site.tenantId, path);
  if (page?.kind === "redirect") redirect(`${basePath}${page.to}`);
  if (page?.kind === "item") {
    return (
      <PublicItemRenderer item={page.item} sectionPath={page.sectionPath} basePath={basePath} previewThemeId={previewThemeId} />
    );
  }
  if (page?.kind === "section") {
    return <PublicPathListing publicPath={page.section} basePath={basePath} page={listPage} previewThemeId={previewThemeId} sample={sample} />;
  }
  notFound();
}
