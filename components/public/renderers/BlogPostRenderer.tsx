import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { TipTapContent } from "../TipTapContent";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";
import { coverStyle } from "@/lib/domain/content/cover-image";

type BlogPostItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    blogPostPayload: true;
  };
}>;

export function BlogPostRenderer({ item, crumbs }: { item: BlogPostItem; crumbs: Crumb[] }) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const payload = item.blogPostPayload;
  const cover = coverStyle(payload?.coverImageUrl, payload?.coverPosition);

  return (
    <article className="max-w-2xl mx-auto px-6 py-20 pub-page pub-article">
      <Breadcrumbs crumbs={crumbs} />

      {/* Cover image */}
      {cover && (
        <div
          className="w-full h-64 mb-10 rounded-xl overflow-hidden bg-(--pub-well)"
          style={cover}
        />
      )}

      {/* Header */}
      <header className="pub-article-head mb-10">
        {item.publicTags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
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
        <h1 className="text-4xl font-bold pub-title leading-tight mb-4">
          <span className="pub-gild">{title}</span>
        </h1>
        {payload?.excerpt && (
          <p className="pub-lede text-lg text-(--pub-soft) leading-relaxed">{payload.excerpt}</p>
        )}
        <div className="pub-meta mt-5 flex items-center gap-3 text-xs text-(--pub-faint)">
          {item.firstPublishedAt && (
            <time dateTime={item.firstPublishedAt.toISOString()}>
              {item.firstPublishedAt.toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </time>
          )}
          {revision?.readingTimeMinutes && (
            <>
              <span>·</span>
              <span>{revision.readingTimeMinutes} min read</span>
            </>
          )}
        </div>
      </header>

      {/* Body */}
      {revision && (
        <TipTapContent
          bodyJson={revision.bodyJson as JSONContent}
          className="public-prose public-prose--lg"
        />
      )}
    </article>
  );
}
