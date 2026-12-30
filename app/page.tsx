/**
 * Home dispatcher.
 *
 * Routes `/` to one of three components based on the request host:
 *
 *   1. host = PLATFORM_DOMAIN (thinketh.is)
 *      → <ThinkethLanding /> — the platform's marketing landing, no tenant lookup
 *   2. tenant.slug = "david" && tenant.isPersonal
 *      → <PersonalHome />   — David's code-driven personal home
 *   3. otherwise
 *      → <DefaultTenantIndex /> — generic landing for any other tenant
 *
 * The dispatcher itself does NO data fetching — each home component fetches
 * its own slice. This keeps the dispatcher trivial and lets each surface
 * evolve independently. The landing reads only the pricing-mode switch; the
 * other two share an identical-shape query that the React server runtime
 * dedupes per request.
 *
 * Why dispatch on host BEFORE tenant lookup: the platform domain
 * (thinketh.is) won't have a TenantHost row — it's not a tenant, it's
 * the platform's own marketing surface. Special-casing it here avoids a
 * useless DB lookup and a confusing "unconfigured" fallback.
 */

import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getCurrentTenant, normalizeHost } from "@/lib/domain/tenancy";
import { ThinkethLanding } from "@/components/platform/landing/ThinkethLanding";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import { tenantSiteMetadata } from "@/lib/domain/platform/site-brand";
import { PersonalHome } from "@/components/home/PersonalHome";
import { DefaultTenantIndex } from "@/components/home/DefaultTenantIndex";
import { readPageNumber } from "@/lib/domain/publishing/site-listing";
import { PublishedFrame } from "@/components/public/PublishedFrame";

export const revalidate = 60;

const PERSONAL_HOME_SLUG = "david";

async function isPlatformHost(): Promise<boolean> {
  const platformDomain = process.env.PLATFORM_DOMAIN?.trim().toLowerCase();
  const host = normalizeHost((await headers()).get("host"));
  return Boolean(platformDomain && host === platformDomain);
}

export async function generateMetadata(): Promise<Metadata> {
  if (!(await isPlatformHost())) {
    // A tenant's home is named for its site, never for the platform (D1).
    const ctx = await getCurrentTenant();
    if (!ctx) return {};
    const site = tenantSiteMetadata(ctx.tenant.displayName);
    return { ...site, title: { absolute: ctx.tenant.displayName } };
  }
  return platformMetadata({
    title: "thinketh",
    description:
      "Any intelligence. Thinketh keeps your mind as a garden of connected notes, and lets ChatGPT, Claude, Gemini or a local model work from it, with you, not instead of you.",
    path: "/",
  });
}

export default async function Home({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  // Branch 1: platform marketing surface. Short-circuit before any tenant lookup.
  if (await isPlatformHost()) {
    return <ThinkethLanding />;
  }

  const ctx = await getCurrentTenant();
  if (!ctx) {
    return <UnconfiguredLanding />;
  }

  const { tenant } = ctx;

  // Branch 2: David's hand-crafted personal home. Exact slug match keeps
  // this seam narrow — other tenants don't accidentally inherit it.
  if (tenant.isPersonal && tenant.slug === PERSONAL_HOME_SLUG) {
    return <PersonalHome tenant={tenant} />;
  }

  // Branch 3: generic per-tenant landing.
  return (
    <PublishedFrame site={tenant} viaSubpath={false}>
      <DefaultTenantIndex tenant={tenant} page={readPageNumber((await searchParams).page)} />
    </PublishedFrame>
  );
}

function UnconfiguredLanding() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-8 text-center">
      <h1 className="text-4xl font-bold tracking-tight text-foreground">
        thinketh
      </h1>
      <p className="max-w-md text-base text-gray-600 dark:text-gray-400">
        A personal knowledge space for notes, ideas, and connected thinking.
      </p>
      <div className="flex gap-3">
        <Link
          href="/sign-in"
          className="rounded-lg bg-gold-primary/15 dark:bg-gold-primary/20 px-5 py-2.5 text-sm font-medium text-gold-dark dark:text-gold-primary transition-colors hover:bg-gold-primary/25 dark:hover:bg-gold-primary/30"
        >
          Sign in
        </Link>
        <Link
          href="/sign-up"
          className="rounded-lg border border-black/10 dark:border-white/10 px-5 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/5"
        >
          Create account
        </Link>
      </div>
    </main>
  );
}
