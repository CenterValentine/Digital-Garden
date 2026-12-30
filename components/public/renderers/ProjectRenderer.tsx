import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { TipTapContent } from "../TipTapContent";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";
import { coverStyle } from "@/lib/domain/content/cover-image";

type ProjectItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    projectPayload: true;
  };
}>;

export function ProjectRenderer({ item, crumbs }: { item: ProjectItem; crumbs: Crumb[] }) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const payload = item.projectPayload;
  const cover = coverStyle(payload?.coverImageUrl, payload?.coverPosition);

  return (
    <article className="max-w-2xl mx-auto px-6 py-20 pub-page pub-article">
      <Breadcrumbs crumbs={crumbs} />

      {cover && (
        <div
          className="w-full h-72 mb-10 rounded-xl overflow-hidden bg-(--pub-well)"
          style={cover}
        />
      )}

      <header className="pub-article-head mb-10">
        <div className="flex items-center gap-3 mb-4">
          <span className="px-2 py-0.5 rounded-full text-[11px] bg-(--pub-chip) text-(--pub-muted) border border-(--pub-line-mid) uppercase tracking-wide">
            Project
          </span>
          {payload?.status && payload.status !== "active" && (
            <span className="px-2 py-0.5 rounded-full text-[11px] bg-(--pub-well) text-(--pub-faint) border border-(--pub-line-mid) capitalize">
              {payload.status.replace(/_/g, " ")}
            </span>
          )}
        </div>

        <h1 className="text-4xl font-bold pub-title leading-tight mb-4">
          <span className="pub-gild">{title}</span>
        </h1>

        {item.publicTags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-5">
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

        {payload?.technologies && payload.technologies.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-5">
            {payload.technologies.map((tech) => (
              <span
                key={tech}
                className="px-2.5 py-1 rounded-md text-xs pub-tech bg-indigo-500/10 text-indigo-300 border border-indigo-500/20"
              >
                {tech}
              </span>
            ))}
          </div>
        )}

        <div className="flex gap-3 mt-5">
          {payload?.liveUrl && (
            <a
              href={payload.liveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg pub-button bg-gray-900 text-white dark:bg-white dark:text-black text-sm font-medium hover:bg-gray-900/90 dark:hover:bg-white/90 transition-colors"
            >
              View live
            </a>
          )}
          {payload?.repoUrl && (
            <a
              href={payload.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-(--pub-chip) text-(--pub-soft) border border-(--pub-line-mid) text-sm hover:bg-(--pub-chip) transition-colors"
            >
              Source code
            </a>
          )}
        </div>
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
