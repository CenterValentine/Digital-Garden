import type { Prisma } from "@/lib/database/generated/prisma";
import { ExternalLink } from "lucide-react";
import { WayBack, type ItemPlace } from "./WayBack";
import { coverStyle } from "@/lib/domain/content/cover-image";

type BookmarkItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    bookmarkPayload: true;
  };
}>;

export function BookmarkRenderer({ item, place }: { item: BookmarkItem; place: ItemPlace }) {
  const payload = item.bookmarkPayload;
  if (!payload) return null;

  const cover = coverStyle(payload.ogImageUrl);
  const displayTitle = payload.ogTitle ?? item.publicTitle ?? item.slug;
  const domain = (() => {
    try {
      return new URL(payload.url).hostname.replace(/^www\./, "");
    } catch {
      return payload.url;
    }
  })();

  return (
    <main className="max-w-2xl mx-auto px-6 py-20">
      <WayBack place={place} sectionTitle={item.path.title} />

      <a
        href={payload.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block group rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden hover:border-black/20 dark:hover:border-white/20 transition-colors bg-black/3 dark:bg-white/3"
      >
        {cover && (
          <div
            className="w-full h-48 bg-black/5 dark:bg-white/5"
            style={cover}
          />
        )}
        <div className="p-6">
          <div className="flex items-center gap-1.5 text-xs text-black/45 dark:text-white/30 mb-2">
            <ExternalLink className="w-3 h-3" />
            <span>{domain}</span>
          </div>
          <h2 className="text-xl font-semibold text-gray-900 dark:text-white group-hover:text-black/90 dark:group-hover:text-white/90 mb-2">
            {displayTitle}
          </h2>
          {payload.ogDescription && (
            <p className="text-sm text-black/60 dark:text-white/50 leading-relaxed line-clamp-3">
              {payload.ogDescription}
            </p>
          )}
        </div>
      </a>

      {item.publicTags.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-6">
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
    </main>
  );
}
