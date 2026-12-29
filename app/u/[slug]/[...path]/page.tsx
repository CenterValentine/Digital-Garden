/**
 * Subpath tenant content: /u/<slug>/<...path>
 *
 * Mirrors `app/(public)/[...path]/page.tsx` but resolves the tenant
 * from the URL slug rather than the request host. Shares the
 * resolvers in lib/domain/tenancy/public-render.ts so render
 * semantics stay identical between the two route surfaces.
 *
 * Difference from the host-based catch-all:
 *   - Tenant comes from URL `slug` not Host header
 *   - Redirects within this tenant rewrite to /u/<slug>/<target>
 *     (preserves the subpath prefix)
 */

import { notFound, permanentRedirect } from "next/navigation";
import { withPageTrace } from "@/lib/core/logger";
import {
  assertPlatformHost,
  resolveTenantBySlug,
  resolvePublicPage,
} from "@/lib/domain/tenancy";

interface Params {
  slug: string;
  path: string[];
}

export const revalidate = 60;

export default async function TenantSubpathCatchAll({
  params,
}: {
  params: Promise<Params>;
}) {
  const { slug, path: segments } = await params;
  const fullPath = "/" + segments.join("/");
  return withPageTrace(
    {
      route: "/u/[slug]/[...path]",
      attrs: { slug, path: fullPath },
    },
    () => renderSubpathContent(slug, segments),
  );
}

async function renderSubpathContent(
  slug: string,
  segments: string[],
) {
  // /u/ routes are platform-only — 404 if called on a custom-host tenant
  // (e.g. davidvalentine.org/u/anyone/some-path). See app/u/[slug]/page.tsx
  // for rationale.
  await assertPlatformHost();

  const tenant = await resolveTenantBySlug(slug);
  if (!tenant) {
    notFound();
  }

  const subpathPrefix = `/u/${tenant.slug}`;

  const page = await resolvePublicPage(tenant.tenantId, segments);
  if (page?.kind === "redirect") permanentRedirect(`${subpathPrefix}${page.to}`);

  if (page?.kind === "item") {
    const { PublicItemRenderer } = await import(
      "../../../../components/public/renderers/PublicItemRenderer"
    );
    return <PublicItemRenderer item={page.item} sectionPath={page.sectionPath} basePath={subpathPrefix} />;
  }

  if (page?.kind === "section") {
    const { PublicPathListing } = await import(
      "../../../../components/public/renderers/PublicPathListing"
    );
    return <PublicPathListing publicPath={page.section} basePath={subpathPrefix} />;
  }

  notFound();
}
