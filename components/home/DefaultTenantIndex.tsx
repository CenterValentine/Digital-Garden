/**
 * DefaultTenantIndex — generic landing for any tenant without a code-driven
 * personal home.
 *
 * Rendered by app/page.tsx when the resolved tenant is NOT David's personal
 * tenant (i.e. any user who claims a custom hostname or visits via subdomain).
 * Uses the tenant's displayName as the page title and lists their published
 * sections + recent items, as the parts the owner arranged (themes/parts.ts). Functionally similar to PersonalHome today, but
 * parameterized over the tenant — adding a new site means a working landing
 * page immediately, no code changes required. The same page serves /u/<slug>,
 * with `basePath` in front of its links.
 *
 * Future enhancement seam: the plan reserves Tenant.homeTemplate as a
 * nullable field so a future template-picker can branch off this component.
 * For now, every non-David tenant gets this default rendering.
 */

import Link from "next/link";
import { Part } from "@/components/public/parts/Part";
import { ArticleRows, Newest, Pager } from "@/components/public/parts/ArticleList";
import { FrontHero } from "@/components/public/parts/Hero";
import { SectionList } from "@/components/public/parts/SectionList";
import { prisma } from "@/lib/database/client";
import { siteTagline } from "@/lib/domain/platform/site-brand";
import { loadPageDesign } from "@/lib/domain/publishing/themes/server/design";
import {
  loadArticlePage,
  loadNewest,
  loadRingArticles,
  loadSectionRows,
} from "@/lib/domain/publishing/site-listing";
import { shownParts } from "@/lib/domain/publishing/themes/parts";
import type { ResolvedTenant } from "@/lib/domain/tenancy";

export async function DefaultTenantIndex({
  tenant,
  basePath = "",
  page = 1,
  previewThemeId,
}: {
  tenant: ResolvedTenant;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
  /** Which page of the recent articles. */
  page?: number;
  /** A draft theme being previewed. */
  previewThemeId?: string;
}) {
  const { tenantId } = tenant;
  const design = await loadPageDesign(tenantId, tenant.ownerId, previewThemeId);
  const { look } = design;
  const theme = design.themeId;
  const parts = shownParts("front", design.parts?.front);
  const showsNewest = parts.includes("newest");

  const [articleCount, sections, newest, recent, grown] = await Promise.all([
    prisma.publicItem.count({ where: { tenantId, state: "published", deletedAt: null } }),
    loadSectionRows(tenantId, null, basePath),
    showsNewest ? loadNewest(tenantId, basePath) : [],
    parts.includes("recent") ? loadArticlePage({ tenantId, basePath, page, skipNewest: showsNewest }) : null,
    // Thinketh dates the garden from the first article; Growth Rings draws them.
    parts.includes("hero") && theme !== "classic" ? loadRingArticles(tenantId, basePath) : null,
  ]);
  const here = basePath || "/";

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className="pub-page pub-directory pub-front mx-auto px-6 pb-20">
      {parts.includes("hero") ? null : <h1 className="sr-only">{tenant.displayName}</h1>}

      {parts.map((part) => {
        if (part === "hero") {
          return (
            <FrontHero
              key={part}
              theme={theme}
              name={tenant.displayName}
              tagline={siteTagline(look)}
              since={grown?.since ?? null}
              rings={grown?.rings ?? []}
              total={articleCount}
            />
          );
        }
        if (part === "newest" && newest[0]) {
          return (
            <Part key={part} name={part} title="Newest">
              <Newest article={newest[0]} />
            </Part>
          );
        }
        if (part === "sections" && sections.length > 0) {
          return (
            <Part key={part} name={part} title="Sections">
              <SectionList sections={sections} theme={theme} />
            </Part>
          );
        }
        if (part === "recent" && recent && recent.rows.length > 0) {
          return (
            <Part key={part} name={part} title={showsNewest ? "Recently grown" : "Articles"}>
              <ArticleRows articles={recent.rows} show="section" />
              <Pager list={recent} here={here} />
            </Part>
          );
        }
        return null;
      })}

      {sections.length === 0 && articleCount === 0 && (
        <div className="py-16 text-center">
          <p className="text-(--pub-subtle) text-sm">Nothing published yet.</p>
          <p className="text-(--pub-subtle) text-xs mt-2">
            The owner of this site hasn&apos;t published anything yet.
          </p>
        </div>
      )}

      {basePath ? null : (
        <footer className="mt-16 pt-8 border-t border-(--pub-line) flex items-center justify-between">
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
