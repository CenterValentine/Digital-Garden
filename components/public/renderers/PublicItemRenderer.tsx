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
import type { ItemPlace } from "./WayBack";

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
  place: ItemPlace;
}

export function PublicItemRenderer({
  item,
  sectionPath,
  basePath = "",
}: {
  item: PublicItemWithPayloads;
  /** The section's path on its site, parents included. */
  sectionPath: string;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
}) {
  const place: ItemPlace = { home: basePath || "/", section: `${basePath}${sectionPath}` };
  return (
    <>
      {/* The Markdown alternate for AI readers (MCP-APPS-PLAN §8). React hoists a
          <link> to the document head wherever it is rendered. Only a site's own
          address serves it. */}
      {basePath ? null : (
        <link rel="alternate" type="text/markdown" href={`${sectionPath}/${item.slug}.md`} />
      )}
      <PublicItemBody item={item} place={place} />
    </>
  );
}

function PublicItemBody({ item, place }: Props) {
  switch (item.payloadType) {
    case "blog_post":
      return <BlogPostRenderer item={item} place={place} />;
    case "page":
      return <PageRenderer item={item} />;
    case "bookmark":
      return <BookmarkRenderer item={item} place={place} />;
    case "project":
      return <ProjectRenderer item={item} place={place} />;
    case "case_study":
      return <CaseStudyRenderer item={item} place={place} />;
    case "profile_section":
      return <ProfileSectionRenderer item={item} place={place} />;
    case "media_item":
      return <MediaItemRenderer item={item} place={place} />;
    default:
      return <FallbackRenderer item={item} />;
  }
}

function FallbackRenderer({ item }: Pick<Props, "item">) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const typeLabel = item.payloadType.replace(/_/g, " ");

  return (
    <main className="max-w-2xl mx-auto px-6 py-20">
      <p className="text-xs text-black/45 dark:text-white/30 uppercase tracking-widest mb-3">
        {typeLabel}
      </p>
      <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-6">{title}</h1>

      {item.publicTags.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-8">
          {item.publicTags.map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-full text-[11px] bg-black/8 dark:bg-white/8 text-black/60 dark:text-white/50 border border-black/10 dark:border-white/10"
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
