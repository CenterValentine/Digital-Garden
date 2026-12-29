/**
 * A directory page: what is in one section, and the sections inside it.
 */

import { prisma } from "@/lib/database/client";
import { coverStyle } from "@/lib/domain/content/cover-image";
import { siteTheme } from "@/lib/domain/platform/site-brand";
import { readSiteLook } from "@/lib/domain/platform/site-look";
import { loadCrumbs } from "@/lib/domain/publishing/site-nav";
import { Breadcrumbs } from "../Breadcrumbs";
import { EntryList, type Entry } from "../EntryList";

interface PublicItemCard {
  id: string;
  slug: string;
  publicTitle: string | null;
  payloadType: string;
  publicTags: string[];
  firstPublishedAt: Date | null;
  blogPostPayload: { excerpt: string | null; coverImageUrl: string | null } | null;
}

interface PathData {
  id: string;
  ownerId: string;
  tenantId: string | null;
  parentId: string | null;
  title: string;
  description?: string | null;
  /** Its path on the site, parents included. */
  fullPath: string;
  items: PublicItemCard[];
}

interface Props {
  publicPath: PathData;
  /** Off when a site header already gives the way back (PersonalPublishedShell). */
  showBackLink?: boolean;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
}

const PUBLISHED = { state: "published", deletedAt: null } as const;

export async function PublicPathListing({ publicPath, showBackLink = true, basePath = "" }: Props) {
  const tenantId = publicPath.tenantId;
  const look = tenantId ? await readSiteLook({ ownerId: publicPath.ownerId, tenantId }) : undefined;
  const [crumbs, inside] = await Promise.all([
    showBackLink && tenantId
      ? loadCrumbs({
          tenantId,
          look,
          sectionId: publicPath.parentId,
          basePath,
          at: `${basePath}${publicPath.fullPath}`,
        })
      : [],
    prisma.publicPath.findMany({
      where: { parentId: publicPath.id, tenantId },
      orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
      include: {
        _count: { select: { items: { where: PUBLISHED }, children: true } },
        items: {
          where: PUBLISHED,
          orderBy: { lastPublishedAt: "desc" },
          take: 10,
          select: {
            id: true,
            slug: true,
            publicTitle: true,
            payloadType: true,
            publicTags: true,
            firstPublishedAt: true,
            blogPostPayload: { select: { excerpt: true, coverImageUrl: true } },
          },
        },
      },
    }),
  ]);

  const here = `${basePath}${publicPath.fullPath}`;
  const entry = (item: PublicItemCard, path: string): Entry => ({
    key: item.id,
    href: `${path}/${item.slug}`,
    title: item.publicTitle ?? item.slug,
    intro: item.blogPostPayload?.excerpt,
    kind: item.payloadType.replace(/_/g, " "),
    date: item.firstPublishedAt,
    tags: item.publicTags,
    cover: coverStyle(item.blogPostPayload?.coverImageUrl),
  });
  const grouped = siteTheme(look).directory === "index";

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className={`pub-page pub-directory max-w-3xl mx-auto px-6 pb-20 ${showBackLink ? "pt-20" : ""}`}>
      <Breadcrumbs crumbs={crumbs} />

      <header className="mb-12">
        <h1 className="pub-title text-3xl font-bold mb-3">{publicPath.title}</h1>
        {publicPath.description && <p className="text-lg text-(--pub-muted)">{publicPath.description}</p>}
      </header>

      {inside.length > 0 && !grouped ? (
        <section className="mb-12">
          <h2 className="pub-section-label">Sections</h2>
          <EntryList
            compact
            entries={inside.map((section) => ({
              key: section.id,
              href: `${here}/${section.slug}`,
              title: section.title,
              intro: section.description,
              count: countLabel(section._count.items, section._count.children),
            }))}
          />
        </section>
      ) : null}

      {publicPath.items.length === 0 && inside.length === 0 ? (
        <p className="text-(--pub-faint) text-sm">No published content yet.</p>
      ) : publicPath.items.length > 0 ? (
        <EntryList items entries={publicPath.items.map((item) => entry(item, here))} />
      ) : null}

      {grouped
        ? inside.map((section) => (
            <section key={section.id} className="mt-12">
              <h2 className="pub-section-label">
                <a href={`${here}/${section.slug}`}>{section.title}</a>
              </h2>
              {section.items.length > 0 ? (
                <EntryList items entries={section.items.map((item) => entry(item, `${here}/${section.slug}`))} />
              ) : (
                <p className="text-(--pub-faint) text-sm">
                  {section._count.children > 0 ? "See the sections inside." : "Nothing here yet."}
                </p>
              )}
            </section>
          ))
        : null}
    </div>
  );
}

/** A section that only holds sections shouldn't read as empty. */
function countLabel(items: number, sections: number): string {
  if (items === 0 && sections > 0) return `${sections} ${sections === 1 ? "section" : "sections"}`;
  return String(items);
}
