/**
 * PublicItemRenderer — dispatches to the correct renderer based on payloadType.
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { BlogPostRenderer } from "./BlogPostRenderer";
import { PageRenderer } from "./PageRenderer";
import { BookmarkRenderer } from "./BookmarkRenderer";
import { ProjectRenderer } from "./ProjectRenderer";
import { CaseStudyRenderer } from "./CaseStudyRenderer";
import { ProfileSectionRenderer } from "./ProfileSectionRenderer";
import { MediaItemRenderer } from "./MediaItemRenderer";
import { TipTapContent } from "../TipTapContent";
import { Breadcrumbs } from "../Breadcrumbs";
import { ArticleRows } from "../parts/ArticleList";
import { Part } from "../parts/Part";
import { ReadingRing } from "../parts/ReadingRing";
import { loadNewest } from "@/lib/domain/publishing/site-listing";
import { shownParts } from "@/lib/domain/publishing/themes/parts";
import { loadPageDesign } from "@/lib/domain/publishing/themes/server/design";
import { loadCrumbs } from "@/lib/domain/publishing/site-nav";
import type { Crumb } from "@/lib/domain/publishing/site-nav";

export type PublicItemWithPayloads = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    blogPostPayload: true;
    projectPayload: true;
    profileSectionPayload: true;
    caseStudyPayload: true;
    bookmarkPayload: true;
    pagePayload: true;
    mediaItemPayload: true;
  };
}>;

interface Props {
  item: PublicItemWithPayloads;
  crumbs: Crumb[];
}

export async function PublicItemRenderer({
  item,
  sectionPath,
  basePath = "",
  previewThemeId,
}: {
  item: PublicItemWithPayloads;
  /** The section's path on its site, parents included. */
  sectionPath: string;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
  /** A draft theme being previewed. */
  previewThemeId?: string;
}) {
  const tenantId = item.tenantId;
  const design = tenantId ? await loadPageDesign(tenantId, item.ownerId, previewThemeId) : null;
  const look = design?.look;
  const crumbs = tenantId ? await loadCrumbs({ tenantId, look, sectionId: item.pathId, basePath, at: `${basePath}${sectionPath}/${item.slug}` }) : [];
  const more =
    tenantId && shownParts("article", design?.parts?.article).includes("recent")
      ? await loadNewest(tenantId, basePath, { pathId: item.pathId, except: item.id, take: 3 })
      : [];
  return (
    <>
      {/* The Markdown alternate for AI readers (MCP-APPS-PLAN §8). React hoists a
          <link> to the document head wherever it is rendered. Only a site's own
          address serves it. */}
      {basePath ? null : (
        <link rel="alternate" type="text/markdown" href={`${sectionPath}/${item.slug}.md`} />
      )}
      <PublicItemBody item={item} crumbs={crumbs} />
      {more.length > 0 ? (
        <div className="pub-directory pub-after mx-auto px-6 pb-16">
          <Part name="recent" title={`More from ${item.path.title}`}>
            <ArticleRows articles={more} show="minutes" />
          </Part>
        </div>
      ) : null}
      {design?.themeId === "thinketh" ? <ReadingRing /> : null}
    </>
  );
}

function PublicItemBody({ item, crumbs }: Props) {
  switch (item.payloadType) {
    case "blog_post":
      return <BlogPostRenderer item={item} crumbs={crumbs} />;
    case "page":
      return <PageRenderer item={item} crumbs={crumbs} />;
    case "bookmark":
      return <BookmarkRenderer item={item} crumbs={crumbs} />;
    case "project":
      return <ProjectRenderer item={item} crumbs={crumbs} />;
    case "case_study":
      return <CaseStudyRenderer item={item} crumbs={crumbs} />;
    case "profile_section":
      return <ProfileSectionRenderer item={item} crumbs={crumbs} />;
    case "media_item":
      return <MediaItemRenderer item={item} crumbs={crumbs} />;
    default:
      return <FallbackRenderer item={item} crumbs={crumbs} />;
  }
}

function FallbackRenderer({ item, crumbs }: Props) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const typeLabel = item.payloadType.replace(/_/g, " ");

  return (
    <main className="max-w-2xl mx-auto px-6 py-20 pub-page">
      <Breadcrumbs crumbs={crumbs} />

      <p className="text-xs text-(--pub-faint) uppercase tracking-widest mb-3">
        {typeLabel}
      </p>
      <h1 className="text-3xl font-bold pub-title mb-6">{title}</h1>

      {item.publicTags.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-8">
          {item.publicTags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-full text-[11px] bg-(--pub-chip) text-(--pub-muted) border border-(--pub-line-mid)"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      {revision?.bodyJson && (
        <TipTapContent
          bodyJson={revision.bodyJson as JSONContent}
          className="public-prose"
        />
      )}
    </main>
  );
}
