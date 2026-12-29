/**
 * DefaultTenantIndex — generic landing for any tenant without a code-driven
 * personal home.
 *
 * Rendered by app/page.tsx when the resolved tenant is NOT David's personal
 * tenant (i.e. any user who claims a custom hostname or visits via subdomain).
 * Uses the tenant's displayName as the page title and lists their published
 * sections + recent items. Functionally similar to PersonalHome today, but
 * parameterized over the tenant — adding a new site means a working landing
 * page immediately, no code changes required. The same page serves /u/<slug>,
 * with `basePath` in front of its links.
 *
 * Future enhancement seam: the plan reserves Tenant.homeTemplate as a
 * nullable field so a future template-picker can branch off this component.
 * For now, every non-David tenant gets this default rendering.
 */

import { loadSectionPaths } from "@/lib/domain/tenancy/publish-destination";
import Link from "next/link";
import { prisma } from "@/lib/database/client";
import type { ResolvedTenant } from "@/lib/domain/tenancy";

export async function DefaultTenantIndex({
  tenant,
  basePath = "",
}: {
  tenant: ResolvedTenant;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
}) {
  const [sectionPathOf, paths, recentItems] = await Promise.all([
    loadSectionPaths(tenant.tenantId),
    prisma.publicPath.findMany({
      where: { tenantId: tenant.tenantId, parentId: null },
      include: {
        _count: {
          select: {
            items: { where: { state: "published", deletedAt: null } },
          },
        },
      },
      orderBy: { title: "asc" },
    }),
    prisma.publicItem.findMany({
      where: { tenantId: tenant.tenantId, state: "published", deletedAt: null },
      select: {
        id: true,
        slug: true,
        publicTitle: true,
        payloadType: true,
        firstPublishedAt: true,
        lastPublishedAt: true,
        pathId: true,
        path: { select: { slug: true, title: true } },
        blogPostPayload: { select: { excerpt: true } },
      },
      orderBy: { lastPublishedAt: "desc" },
      take: 10,
    }),
  ]);

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className="max-w-3xl mx-auto px-6 py-20">
      <header className="mb-16">
        <h1 className="text-4xl font-bold tracking-tight mb-3">
          {tenant.displayName}
        </h1>
        <p className="text-lg text-black/60 dark:text-white/50">
          Published notes, essays, and ideas.
        </p>
      </header>

      {paths.length > 0 && (
        <section className="mb-16">
          <h2 className="text-xs uppercase tracking-wider text-black/55 dark:text-white/50 mb-6">
            Sections
          </h2>
          <div className="space-y-3">
            {paths.map((path) => (
              <Link
                key={path.id}
                href={`${basePath}/${path.slug}`}
                className="group flex items-center justify-between rounded-xl border border-black/8 dark:border-white/8 bg-black/3 dark:bg-white/3 px-5 py-4 hover:border-black/15 dark:hover:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                <div>
                  <div className="text-base font-medium">{path.title}</div>
                  {path.description && (
                    <div className="text-sm text-black/55 dark:text-white/50 mt-0.5">
                      {path.description}
                    </div>
                  )}
                </div>
                <span className="text-sm text-black/55 dark:text-white/50 group-hover:text-black/70 dark:group-hover:text-white/60 transition-colors tabular-nums">
                  {path._count.items}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {recentItems.length > 0 && (
        <section>
          <h2 className="text-xs uppercase tracking-wider text-black/55 dark:text-white/50 mb-6">
            Recent
          </h2>
          <div className="space-y-3">
            {recentItems.map((item) => (
              <Link
                key={item.id}
                href={`${basePath}${sectionPathOf(item.pathId, item.path.slug)}/${item.slug}`}
                className="group flex flex-col gap-1 rounded-xl border border-black/8 dark:border-white/8 bg-black/3 dark:bg-white/3 px-5 py-4 hover:border-black/15 dark:hover:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                <div className="text-sm font-medium">
                  {item.publicTitle ?? item.slug}
                </div>
                {item.blogPostPayload?.excerpt && (
                  <div className="text-xs text-black/55 dark:text-white/50 line-clamp-1">
                    {item.blogPostPayload.excerpt}
                  </div>
                )}
                <div className="text-xs text-black/55 dark:text-white/50 mt-0.5">
                  {item.path.title}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {paths.length === 0 && recentItems.length === 0 && (
        <div className="py-16 text-center">
          <p className="text-black/55 dark:text-white/50 text-sm">Nothing published yet.</p>
          <p className="text-black/55 dark:text-white/50 text-xs mt-2">
            The owner of this site hasn&apos;t published anything yet.
          </p>
        </div>
      )}

      {basePath ? null : (
        <footer className="mt-24 pt-8 border-t border-black/8 dark:border-white/8 flex items-center justify-between">
          <span className="text-xs text-black/55 dark:text-white/50">{tenant.displayName}</span>
          <Link
            href="/sign-in"
            className="text-xs text-black/55 dark:text-white/50 hover:text-black/70 dark:hover:text-white/60 transition-colors"
          >
            Sign in
          </Link>
        </footer>
      )}
    </div>
  );
}
