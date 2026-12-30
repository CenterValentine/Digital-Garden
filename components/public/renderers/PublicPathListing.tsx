/**
 * A directory page: one section's title, the sections inside it, and its
 * articles a page at a time, in the order the owner arranged (themes/parts.ts).
 */

import { notFound } from "next/navigation";
import { loadPageDesign } from "@/lib/domain/publishing/themes/server/design";
import { loadArticlePage, loadNewest, loadSectionRows } from "@/lib/domain/publishing/site-listing";
import { loadCrumbs } from "@/lib/domain/publishing/site-nav";
import { shownParts } from "@/lib/domain/publishing/themes/parts";
import { Breadcrumbs } from "../Breadcrumbs";
import { ArticleRows, Pager } from "../parts/ArticleList";
import { SectionHead } from "../parts/Hero";
import { Part } from "../parts/Part";
import { SectionList } from "../parts/SectionList";

interface PathData {
  id: string;
  ownerId: string;
  tenantId: string | null;
  parentId: string | null;
  title: string;
  description?: string | null;
  /** Its path on the site, parents included. */
  fullPath: string;
}

interface Props {
  publicPath: PathData;
  /** Off when a site header already gives the way back (PersonalPublishedShell). */
  showBackLink?: boolean;
  /** Prefix for links, when the site is served under a subpath (/u/<slug>). */
  basePath?: string;
  /** Which page of the articles. */
  page?: number;
  /** A draft theme being previewed. */
  previewThemeId?: string;
}

export async function PublicPathListing({ publicPath, showBackLink = true, basePath = "", page = 1, previewThemeId }: Props) {
  const { tenantId } = publicPath;
  if (!tenantId) notFound();
  const design = await loadPageDesign(tenantId, publicPath.ownerId, previewThemeId);
  const { look } = design;
  const theme = design.themeId;
  const parts = shownParts("section", design.parts?.section);

  const [crumbs, siblings, inside, articles, everywhere] = await Promise.all([
    showBackLink
      ? loadCrumbs({
          tenantId,
          look,
          sectionId: publicPath.parentId,
          basePath,
          current: publicPath.title,
          at: `${basePath}${publicPath.fullPath}`,
        })
      : [],
    loadSectionRows(tenantId, publicPath.parentId, basePath),
    loadSectionRows(tenantId, publicPath.id, basePath),
    loadArticlePage({ tenantId, basePath, pathId: publicPath.id, page }),
    parts.includes("recent") ? loadNewest(tenantId, basePath, { take: 5 }) : [],
  ]);

  const here = `${basePath}${publicPath.fullPath}`;
  const self = siblings.find((section) => section.id === publicPath.id);

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className={`pub-page pub-directory pub-section-page mx-auto px-6 pb-20 ${showBackLink ? "pt-20" : ""}`}>
      <Breadcrumbs crumbs={crumbs} />
      {parts.includes("head") ? null : <h1 className="sr-only">{publicPath.title}</h1>}

      {parts.map((part) => {
        if (part === "head") {
          return (
            <SectionHead
              key={part}
              theme={theme}
              title={publicPath.title}
              about={publicPath.description}
              articles={self?.articles ?? articles.total}
            />
          );
        }
        if (part === "sections" && inside.length > 0) {
          return (
            <Part key={part} name={part} title="Inside">
              <SectionList sections={inside} theme={theme} />
            </Part>
          );
        }
        if (part === "articles" && articles.rows.length > 0) {
          return (
            <Part key={part} name={part} title="Articles">
              <ArticleRows articles={articles.rows} show="minutes" />
              <Pager list={articles} here={here} />
            </Part>
          );
        }
        if (part === "recent" && everywhere.length > 0) {
          return (
            <Part key={part} name={part} title="Recently grown">
              <ArticleRows articles={everywhere} show="section" />
            </Part>
          );
        }
        return null;
      })}

      {articles.total === 0 && inside.length === 0 && (
        <p className="text-(--pub-faint) text-sm">No published content yet.</p>
      )}
    </div>
  );
}
