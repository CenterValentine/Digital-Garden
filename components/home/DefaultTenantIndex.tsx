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
import { EntryList } from "@/components/public/EntryList";
import { siteTheme } from "@/lib/domain/platform/site-brand";
import { readSiteLook } from "@/lib/domain/platform/site-look";

export async function DefaultTenantIndex({
  tenant,
  basePath = "",
}: {
  tenant: ResolvedTenant;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
}) {
  const [look, sectionPathOf, paths, recentItems] = await Promise.all([
    readSiteLook(tenant),
    loadSectionPaths(tenant.tenantId),
    prisma.publicPath.findMany({
      where: { tenantId: tenant.tenantId, parentId: null },
      include: {
        _count: {
          select: {
            items: { where: { state: "published", deletedAt: null } },
            children: true,
          },
        },
      },
      orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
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

  // The plain rows are the "cards" arrangement's front page; the others shape
  // the recent articles the way they shape a directory.
  const arrangement = siteTheme(look).directory;

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className="pub-page pub-directory max-w-3xl mx-auto px-6 py-20">
      <header className="mb-16">
        <h1 className="pub-title pub-front-title text-4xl font-bold tracking-tight mb-3">
          {tenant.displayName}
        </h1>
        <p className="pub-front-intro text-lg text-(--pub-muted)">
          Published notes, essays, and ideas.
        </p>
      </header>

      {paths.length > 0 && (
        <section className="mb-16">
          <h2 className="pub-section-label">Sections</h2>
          <EntryList
            compact
            entries={paths.map((path) => ({
              key: path.id,
              href: `${basePath}/${path.slug}`,
              title: path.title,
              intro: path.description,
              count:
                path._count.items === 0 && path._count.children > 0
                  ? `${path._count.children} ${path._count.children === 1 ? "section" : "sections"}`
                  : String(path._count.items),
            }))}
          />
        </section>
      )}

      {recentItems.length > 0 && (
        <section>
          <h2 className="pub-section-label">Recent</h2>
          <EntryList
            items
            compact={arrangement === "cards" || arrangement === "index"}
            entries={recentItems.map((item) => ({
              key: item.id,
              href: `${basePath}${sectionPathOf(item.pathId, item.path.slug)}/${item.slug}`,
              title: item.publicTitle ?? item.slug,
              intro: item.blogPostPayload?.excerpt,
              kind: item.path.title,
              // The list and magazine arrangements show when; the plain rows never did.
              date: arrangement === "cards" || arrangement === "index" ? null : item.firstPublishedAt,
            }))}
          />
        </section>
      )}

      {paths.length === 0 && recentItems.length === 0 && (
        <div className="py-16 text-center">
          <p className="text-(--pub-subtle) text-sm">Nothing published yet.</p>
          <p className="text-(--pub-subtle) text-xs mt-2">
            The owner of this site hasn&apos;t published anything yet.
          </p>
        </div>
      )}

      {basePath ? null : (
        <footer className="mt-24 pt-8 border-t border-(--pub-line) flex items-center justify-between">
          <span className="text-xs text-(--pub-subtle)">{tenant.displayName}</span>
          <Link
            href="/sign-in"
            className="text-xs text-(--pub-subtle) hover:text-(--pub-soft) transition-colors"
          >
            Sign in
          </Link>
        </footer>
      )}
    </div>
  );
}
