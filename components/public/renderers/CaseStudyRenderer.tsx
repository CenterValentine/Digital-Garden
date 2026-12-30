import type { Prisma } from "@/lib/database/generated/prisma";
import type { JSONContent } from "@tiptap/core";
import { TipTapContent } from "../TipTapContent";
import { Breadcrumbs } from "../Breadcrumbs";
import type { Crumb } from "@/lib/domain/publishing/site-nav";
import { coverStyle } from "@/lib/domain/content/cover-image";

type CaseStudyItem = Prisma.PublicItemGetPayload<{
  include: {
    path: true;
    publishedRevision: true;
    caseStudyPayload: true;
  };
}>;

function formatDate(date: Date) {
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short" });
}

export function CaseStudyRenderer({ item, crumbs }: { item: CaseStudyItem; crumbs: Crumb[] }) {
  const title = item.publicTitle ?? item.slug;
  const revision = item.publishedRevision;
  const payload = item.caseStudyPayload;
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
        <span className="inline-block px-2 py-0.5 rounded-full text-[11px] bg-(--pub-chip) text-(--pub-muted) border border-(--pub-line-mid) uppercase tracking-wide mb-4">
          Case Study
        </span>

        <h1 className="text-4xl font-bold pub-title leading-tight mb-4">
          <span className="pub-gild">{title}</span>
        </h1>

        {payload?.outcome && (
          <p className="text-lg text-(--pub-soft) leading-relaxed mb-5">{payload.outcome}</p>
        )}

        {/* Meta row */}
        <div className="grid grid-cols-2 gap-4 py-5 border-t border-b border-(--pub-line) mt-5 mb-5">
          {payload?.clientName && (
            <div>
              <p className="text-[10px] uppercase tracking-widest text-(--pub-faint) mb-1">Client</p>
              <p className="text-sm text-(--pub-soft)">{payload.clientName}</p>
            </div>
          )}
          {(payload?.startedAt || payload?.completedAt) && (
            <div>
              <p className="text-[10px] uppercase tracking-widest text-(--pub-faint) mb-1">Timeline</p>
              <p className="text-sm text-(--pub-soft)">
                {payload.startedAt ? formatDate(payload.startedAt) : "—"}
                {" → "}
                {payload.completedAt ? formatDate(payload.completedAt) : "Present"}
              </p>
            </div>
          )}
        </div>

        {payload?.technologies && payload.technologies.length > 0 && (
          <div className="flex flex-wrap gap-2">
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

        {item.publicTags.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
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
