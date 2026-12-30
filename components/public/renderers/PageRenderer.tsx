import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { TipTapContent } from "../TipTapContent";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";
import { coverStyle } from "@/lib/domain/content/cover-image";

type PageItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    pagePayload: true;
  };
}>;

export function PageRenderer({ item, crumbs }: { item: PageItem; crumbs: Crumb[] }) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const payload = item.pagePayload;
  const cover = coverStyle(payload?.coverImageUrl, payload?.coverPosition);

  return (
    <article className="max-w-2xl mx-auto px-6 py-20 pub-page pub-article">
      <Breadcrumbs crumbs={crumbs} />

      {/* Cover image */}
      {cover && (
        <div
          className="w-full h-56 mb-10 rounded-xl overflow-hidden bg-(--pub-well)"
          style={cover}
        />
      )}

      <header className="pub-article-head mb-10">
        <h1 className="text-4xl font-bold pub-title leading-tight">
          <span className="pub-gild">{title}</span>
        </h1>
      </header>

      {revision && (
        <TipTapContent
          bodyJson={revision.bodyJson as JSONContent}
          className="public-prose public-prose--lg"
        />
      )}
    </article>
  );
}
