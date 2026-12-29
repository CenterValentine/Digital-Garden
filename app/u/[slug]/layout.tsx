/**
 * /u/<slug> — a site reached by path on the platform host. Titles it for the
 * site (not the platform) and gives it the same frame as a site's own address.
 * The pages themselves gate on the platform host (assertPlatformHost).
 */
import type { Metadata } from "next";
import { resolveTenantBySlug } from "@/lib/domain/tenancy";
import { ensureTraceContext } from "@/lib/domain/tenancy/resolve-tenant";
import { tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { PublishedFrame } from "@/components/public/PublishedFrame";

/** A layout runs outside any trace, and the lookup's span throws without one. */
function findSite(slug: string) {
  return ensureTraceContext(() => resolveTenantBySlug(slug)).catch(() => null);
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const tenant = await findSite((await params).slug);
  return tenant ? tenantSiteMetadata(tenant.displayName) : {};
}

export default async function SubpathSiteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  return (
    <PublishedFrame site={await findSite((await params).slug)} viaSubpath>
      {children}
    </PublishedFrame>
  );
}
