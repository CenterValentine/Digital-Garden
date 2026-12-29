import type { Prisma } from "@/lib/database/generated/prisma";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";

type MediaItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    mediaItemPayload: true;
  };
}>;

export function MediaItemRenderer({ item, crumbs }: { item: MediaItem; crumbs: Crumb[] }) {
  const title = item.publicTitle ?? item.slug;
  const payload = item.mediaItemPayload;

  return (
    <main className="max-w-4xl mx-auto px-6 py-20 pub-page">
      <Breadcrumbs crumbs={crumbs} />

      <header className="mb-8">
        <h1 className="text-3xl font-bold pub-title mb-2">{title}</h1>
        {payload?.caption && (
          <p className="text-(--pub-muted) text-sm">{payload.caption}</p>
        )}
      </header>

      {/* Media IDs are storage references — resolved by the storage layer at request time.
          Render as a placeholder grid indicating how many items are attached. */}
      {payload && payload.mediaContentIds.length > 0 && (
        <div
          className={`grid gap-3 ${
            payload.displayVariant === "gallery" || payload.displayVariant === "mosaic"
              ? "grid-cols-2 md:grid-cols-3"
              : "grid-cols-1"
          }`}
        >
          {payload.mediaContentIds.map((id) => (
            <div
              key={id}
              className="aspect-video rounded-lg bg-(--pub-well) border border-(--pub-line) flex items-center justify-center text-black/35 dark:text-white/20 text-xs"
            >
              {id.slice(0, 8)}…
            </div>
          ))}
        </div>
      )}

      {payload?.credit && (
        <p className="mt-4 text-xs text-(--pub-faint)">Credit: {payload.credit}</p>
      )}
    </main>
  );
}
