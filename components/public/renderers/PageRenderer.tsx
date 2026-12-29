import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { TipTapContent } from "../TipTapContent";
import { coverStyle } from "@/lib/domain/content/cover-image";

type PageItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    pagePayload: true;
  };
}>;

export function PageRenderer({ item }: { item: PageItem }) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const payload = item.pagePayload;
  const cover = coverStyle(payload?.coverImageUrl, payload?.coverPosition);

  return (
    <article className="max-w-2xl mx-auto px-6 py-20">
      {/* Cover image */}
      {cover && (
        <div
          className="w-full h-56 mb-10 rounded-xl overflow-hidden bg-black/5 dark:bg-white/5"
          style={cover}
        />
      )}

      <header className="mb-10">
        <h1 className="text-4xl font-bold text-gray-900 dark:text-white leading-tight">{title}</h1>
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
