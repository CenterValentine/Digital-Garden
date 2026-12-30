import React from "react";
import type { Metadata } from "next";
import { getCurrentTenant } from "@/lib/domain/tenancy";
import { tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { PublishedFrame } from "@/components/public/PublishedFrame";

/** A published site is titled for itself, never for the platform (D1). */
export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getCurrentTenant();
  return ctx ? tenantSiteMetadata(ctx.tenant.displayName) : {};
}

/** Published pages on a site's own address. */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCurrentTenant();
  return (
    <PublishedFrame site={ctx?.tenant ?? null} viaSubpath={false}>
      {children}
    </PublishedFrame>
  );
}
