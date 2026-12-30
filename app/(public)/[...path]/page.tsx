import { cache } from "react";
import { readPageNumber } from "@/lib/domain/publishing/site-listing";
import type { Metadata } from "next";
import { notFound, permanentRedirect, redirect as nextRedirect } from "next/navigation";
import { withPageTrace } from "@/lib/core/logger";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import {
  getCurrentTenant,
  resolvePublicPage,
  rendersSitePages,
} from "@/lib/domain/tenancy";

interface Params {
  path: string[];
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Shared by the page and generateMetadata: one lookup per request. Keyed on
 * the joined path because `cache()` compares arguments by identity, and a
 * fresh `segments.slice()` array would never hit. Slugs never contain "/".
 */
const resolvePage = cache((tenantId: string, joined: string) =>
  resolvePublicPage(tenantId, joined.split("/")),
);

/** The personal site's hand-built pages (step 0 below), by path. */
const PERSONAL_PAGE_TITLES: Readonly<Record<string, string>> = {
  about: "About",
  results: "Results",
  resume: "Résumé",
  garden: "Garden",
  hobby: "Hobby",
  blog: "Field Notes",
};

/**
 * Titles each published page for itself; the layout adds " · <site name>"
 * (tenantSiteMetadata). Articles carry their excerpt, dates and tags as
 * og:type=article. Unpublished or unknown paths add nothing (the page 404s).
 */
export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { path: segments } = await params;
  const ctx = await getCurrentTenant();
  if (!ctx || segments.length === 0) return {};
  const { tenant } = ctx;

  const personal = rendersSitePages(tenant) ? PERSONAL_PAGE_TITLES[segments.join("/")] : undefined;
  if (personal) return { title: personal };

  const page = await resolvePage(tenant.tenantId, segments.join("/"));
  if (page?.kind === "item") {
    const { item } = page;
    const title = item.publicTitle ?? item.slug;
    const description = item.blogPostPayload?.excerpt ?? undefined;
    const cover = item.blogPostPayload?.coverImageUrl ?? undefined;
    return {
      title,
      description,
      openGraph: {
        type: "article",
        title,
        description,
        siteName: tenant.displayName,
        publishedTime: item.firstPublishedAt?.toISOString(),
        modifiedTime: item.lastPublishedAt?.toISOString(),
        tags: item.publicTags,
        images: cover ? [{ url: cover }] : undefined,
      },
      twitter: { card: cover ? "summary_large_image" : "summary", title, description },
    };
  }

  if (page?.kind !== "section") return {};
  return { title: page.section.title, description: page.section.description ?? undefined };
}

export default async function PublicCatchAll({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: SearchParams;
}) {
  const { path: segments } = await params;
  const fullPath = "/" + segments.join("/");
  // Composer draft preview. Reading searchParams makes preview requests
  // dynamic (bypassing the 60s ISR) — published traffic without the param
  // keeps the cached path.
  const query = await searchParams;
  const wantsDraft = query.preview === "draft";
  const listPage = readPageNumber(query.page);

  return withPageTrace(
    { route: "/(public)/[...path]", attrs: { path: fullPath } },
    () => renderPublic(fullPath, segments, wantsDraft, listPage),
  );
}

async function renderPublic(
  fullPath: string,
  segments: string[],
  wantsDraft: boolean,
  listPage: number,
) {
  // Tenant resolution: header (multi-tenant) → SITE_OWNER_ID fallback
  // (legacy single-tenant). When neither resolves the public surface
  // is unconfigured for this host → show nothing.
  const ctx = await getCurrentTenant();
  if (!ctx) {
    notFound();
  }
  const { tenant } = ctx;

  // 0. Personal-site code-driven pages (davidvalentine.org only). These take
  //    precedence over any DB-published path of the same slug — they are
  //    hand-authored React surfaces, not publishing content. Mirrors the
  //    `tenant.isPersonal && slug === "david"` gate in app/page.tsx.
  if (rendersSitePages(tenant)) {
    const joined = segments.join("/");

    // Draft preview is owner-only: same-host iframe/tab shares the session
    // cookie, so a plain session check suffices. Non-owners silently get the
    // published view rather than an error.
    let draft = false;
    if (wantsDraft) {
      const session = await getCurrentSession();
      draft = session?.user.id === tenant.ownerId;
    }

    if (joined === "about") {
      const [{ AboutPage }, { fetchProseData }] = await Promise.all([
        import("../../../components/personal/AboutPage"),
        import("@/lib/domain/page-layout/resolve"),
      ]);
      const data = await fetchProseData(tenant.tenantId, "about", { draft });
      return <AboutPage data={data ?? undefined} />;
    }
    if (joined === "results") {
      const [{ WorkResultsPage }, { fetchWorkData }] = await Promise.all([
        import("../../../components/personal/WorkResultsPage"),
        import("@/lib/domain/page-layout/resolve"),
      ]);
      const data = await fetchWorkData(tenant.tenantId, { draft });
      return <WorkResultsPage data={data ?? undefined} />;
    }
    if (joined === "resume") {
      const [{ ResumePage }, { fetchResumeData }] = await Promise.all([
        import("../../../components/personal/ResumePage"),
        import("@/lib/domain/page-layout/resolve"),
      ]);
      const data = await fetchResumeData(tenant.tenantId, { draft });
      return <ResumePage data={data ?? undefined} />;
    }
    if (joined === "garden") {
      const { GardenConstructionPage } = await import(
        "../../../components/personal/GardenConstructionPage"
      );
      return <GardenConstructionPage />;
    }
    // "My Garden": the home carousel's "See my garden" CTA lands here.
    if (joined === "hobby") {
      const { OrchardPage } = await import(
        "../../../components/personal/OrchardPage"
      );
      return <OrchardPage />;
    }
    if (joined === "blog") {
      const [{ FieldNotesPage }, { fetchGardenData }] = await Promise.all([
        import("../../../components/personal/FieldNotesPage"),
        import("@/lib/domain/page-layout/resolve"),
      ]);
      const cats = await fetchGardenData(tenant.tenantId, { draft });
      return <FieldNotesPage cats={cats ?? undefined} />;
    }
  }

  // 1. Whatever lives at this address, or where it moved to.
  const page = await resolvePage(tenant.tenantId, segments.join("/"));
  if (page?.kind === "redirect") permanentRedirect(page.to);
  if (page?.kind === "hidden") notFound();

  if (page?.kind === "item") {
    const { item, sectionPath } = page;
    const { PublicItemRenderer } = await import(
      "../../../components/public/renderers/PublicItemRenderer"
    );
    if (tenant.isPersonal && tenant.slug === "david") {
      const { PersonalPublishedShell } = await import("../../../components/personal/PersonalPublishedShell");
      return (
        <PersonalPublishedShell crumb={item.path.title} backHref={sectionPath} backLabel={`Back to ${item.path.title}`}>
          <PublicItemRenderer item={item} sectionPath={sectionPath} />
        </PersonalPublishedShell>
      );
    }
    return <PublicItemRenderer item={item} sectionPath={sectionPath} />;
  }

  if (page?.kind === "section") {
    const { PublicPathListing } = await import(
      "../../../components/public/renderers/PublicPathListing"
    );
    if (tenant.isPersonal && tenant.slug === "david") {
      const { PersonalPublishedShell } = await import("../../../components/personal/PersonalPublishedShell");
      return (
        <PersonalPublishedShell crumb={page.section.title}>
          <PublicPathListing publicPath={page.section} showBackLink={false} page={listPage} />
        </PersonalPublishedShell>
      );
    }
    return <PublicPathListing publicPath={page.section} page={listPage} />;
  }

  // 2. Personal tenant: unbuilt routes gracefully redirect to the garden
  //    home instead of 404ing. Real published paths are resolved above (step
  //    1); this only catches slugs with no content yet (e.g. /contact,
  //    /writing) so they don't dead-end while those pages are in progress.
  if (tenant.isPersonal) {
    nextRedirect("/");
  }

  notFound();
}

// Resolvers are shared with the subpath route — see lib/domain/tenancy/public-render.ts.

export const revalidate = 60; // ISR: revalidate every minute
