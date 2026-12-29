import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getCurrentTenant, normalizeHost } from "@/lib/domain/tenancy";
import { showsThinkethColophon, tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { readShowsCredit } from "@/lib/domain/platform/site-credit";
import { ThinkethColophon } from "@/components/public/ThinkethColophon";
import { MermaidHydrate } from "@/components/public/MermaidHydrate";
import { PublicPageScript } from "@/components/public/PublicPageScript";
import { PublicThemeToggle } from "@/components/public/PublicThemeToggle";

// This layout wraps all public-facing pages.
// It is nested under app/layout.tsx (root) which provides html/body.
// We suppress the default app nav via CSS (same pattern as the notes route).
/** A published site is titled for itself, never for the platform (D1). */
export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getCurrentTenant();
  return ctx ? tenantSiteMetadata(ctx.tenant.displayName) : {};
}

export default async function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Per-request nonce from the proxy, which also sends the page's policy.
  const headerList = await headers();
  const nonce = headerList.get("x-nonce") ?? undefined;
  let colophon = showsThinkethColophon({
    host: normalizeHost(headerList.get("host")),
    viaSubpath: false,
    platformDomain: process.env.PLATFORM_DOMAIN?.trim().toLowerCase(),
  });
  if (colophon) {
    const ctx = await getCurrentTenant();
    if (ctx) colophon = await readShowsCredit(ctx.tenant);
  }
  return (
    // public-route class is used in globals.css to suppress the app nav
    // and remove the default pt-20 padding applied by the root layout.
    // Theme-aware: light mode = white surface + dark text, dark mode =
    // near-black surface + white text. Driven by the root layout's
    // pre-hydration theme script which sets .dark on <html>.
    <div className="public-route min-h-screen bg-white text-gray-900 dark:bg-[#0a0a0a] dark:text-white">
      {children}
      {colophon ? <ThinkethColophon /> : null}
      <PublicThemeToggle />
      <MermaidHydrate />
      <PublicPageScript nonce={nonce} />
    </div>
  );
}
