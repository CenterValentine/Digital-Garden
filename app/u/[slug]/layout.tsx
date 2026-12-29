/**
 * /u/<slug> — a site reached by path on the platform host. Titles it for the
 * site (not the platform) and adds the "Grown in thinketh" colophon (D1).
 * The pages themselves gate on the platform host (assertPlatformHost).
 */
import type { Metadata } from "next";
import { headers } from "next/headers";
import { normalizeHost, resolveTenantBySlug } from "@/lib/domain/tenancy";
import { ensureTraceContext } from "@/lib/domain/tenancy/resolve-tenant";
import { showsThinkethColophon, tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { readShowsCredit } from "@/lib/domain/platform/site-credit";
import { MermaidHydrate } from "@/components/public/MermaidHydrate";
import { PublicPageScript } from "@/components/public/PublicPageScript";
import { ThinkethColophon } from "@/components/public/ThinkethColophon";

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
  const headerList = await headers();
  let colophon = showsThinkethColophon({
    host: normalizeHost(headerList.get("host")),
    viaSubpath: true,
    platformDomain: process.env.PLATFORM_DOMAIN?.trim().toLowerCase(),
  });
  if (colophon) {
    const tenant = await findSite((await params).slug);
    if (tenant) colophon = await readShowsCredit(tenant);
  }
  return (
    <>
      {children}
      {colophon ? (
        // /u/ pages are always dark; keep the colophon on the same surface.
        <div className="dark bg-[#0a0a0a]">
          <ThinkethColophon />
        </div>
      ) : null}
      <MermaidHydrate />
      <PublicPageScript nonce={headerList.get("x-nonce") ?? undefined} />
    </>
  );
}
