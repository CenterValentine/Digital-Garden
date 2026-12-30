import type { Prisma } from "@/lib/database/generated/prisma";
import { ExternalLink } from "lucide-react";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";
import { coverStyle } from "@/lib/domain/content/cover-image";

type BookmarkItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    bookmarkPayload: true;
  };
}>;

export function BookmarkRenderer({ item, crumbs }: { item: BookmarkItem; crumbs: Crumb[] }) {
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
    <main className="max-w-2xl mx-auto px-6 py-20 pub-page">
      <Breadcrumbs crumbs={crumbs} />

      <a
        href={payload.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block group rounded-2xl border border-(--pub-line-mid) overflow-hidden hover:border-(--pub-line-strong) transition-colors bg-(--pub-card)"
      >
        {cover && (
          <div
            className="w-full h-48 bg-(--pub-well)"
            style={cover}
          />
        )}
        <div className="p-6">
          <div className="flex items-center gap-1.5 text-xs text-(--pub-faint) mb-2">
            <ExternalLink className="w-3 h-3" />
            <span>{domain}</span>
          </div>
          <h2 className="text-xl font-semibold pub-title mb-2">
            {displayTitle}
          </h2>
          {payload.ogDescription && (
            <p className="text-sm text-(--pub-muted) leading-relaxed line-clamp-3">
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
              className="px-2 py-0.5 rounded-full text-[11px] bg-(--pub-chip) text-(--pub-muted) border border-(--pub-line-mid)"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
    </main>
  );
}
