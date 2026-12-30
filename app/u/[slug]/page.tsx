/**
 * Subpath site home: /u/<slug>
 *
 * The same page as a site's own address (app/page.tsx), with the site found by
 * its slug instead of the request host. It is how a site is reachable before
 * its own web address works.
 */

import { notFound } from "next/navigation";
import { withPageTrace } from "@/lib/core/logger";
import { readPageNumber } from "@/lib/domain/publishing/site-listing";
import { assertPlatformHost, resolveTenantBySlug } from "@/lib/domain/tenancy";
import { DefaultTenantIndex } from "@/components/home/DefaultTenantIndex";

export const revalidate = 60;

export default async function TenantSubpathHome({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { slug } = await params;
  return withPageTrace({ route: "/u/[slug]", attrs: { slug } }, async () => {
    // Platform host only: a custom domain must not serve other people's sites
    // (davidvalentine.org/u/anyone).
    await assertPlatformHost();
    const tenant = await resolveTenantBySlug(slug);
    if (!tenant) notFound();
    const page = readPageNumber((await searchParams).page);
    return <DefaultTenantIndex tenant={tenant} basePath={`/u/${tenant.slug}`} page={page} />;
  });
}
