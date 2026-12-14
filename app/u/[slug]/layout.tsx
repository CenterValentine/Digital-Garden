/**
 * /u/<slug> — a site reached by path on the platform host. Titles it for the
 * site (not the platform) and adds the "Grown in thinketh" colophon (D1).
 * The pages themselves gate on the platform host (assertPlatformHost).
 */
import type { Metadata } from "next";
import { headers } from "next/headers";
import { normalizeHost, resolveTenantBySlug } from "@/lib/domain/tenancy";
import { showsThinkethColophon, tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { ThinkethColophon } from "@/components/public/ThinkethColophon";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const tenant = await resolveTenantBySlug((await params).slug).catch(() => null);
  return tenant ? tenantSiteMetadata(tenant.displayName) : {};
}

export default async function SubpathSiteLayout({ children }: { children: React.ReactNode }) {
  const colophon = showsThinkethColophon({
    host: normalizeHost((await headers()).get("host")),
    viaSubpath: true,
    platformDomain: process.env.PLATFORM_DOMAIN?.trim().toLowerCase(),
  });
  return (
    <>
      {children}
      {colophon ? (
        // /u/ pages are always dark; keep the colophon on the same surface.
        <div className="dark bg-[#0a0a0a]">
          <ThinkethColophon />
        </div>
      ) : null}
    </>
  );
}
