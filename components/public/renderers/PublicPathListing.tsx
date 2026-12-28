/**
 * PublicPathListing — lists published items under a PublicPath.
 */

import Link from "next/link";

interface PublicItemCard {
  id: string;
  slug: string;
  publicTitle: string | null;
  payloadType: string;
  publicTags: string[];
  firstPublishedAt: Date | null;
  path: { slug: string; title: string };
  blogPostPayload: { excerpt: string | null; coverImageUrl: string | null } | null;
}

interface PathData {
  id: string | null;
  title: string;
  description?: string | null;
  slug: string;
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

export function PublicPathListing({ publicPath, showBackLink = true, basePath = "" }: Props) {
  const { items } = publicPath;

  return (
    // Not a <main>: the root layout has one, and public pages zero its top padding.
    <div className={`max-w-3xl mx-auto px-6 pb-20 ${showBackLink ? "pt-20" : ""}`}>
      {showBackLink ? (
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-[11px] uppercase tracking-widest rounded-full px-4 py-2 mb-12 transition-colors font-medium"
          style={{ background: "rgba(227,164,74,0.18)", color: "#e3a44a", border: "1px solid rgba(227,164,74,0.45)" }}
        >
          ← Back to the garden
        </Link>
      ) : null}

      <header className="mb-12">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-3">{publicPath.title}</h1>
        {publicPath.description && (
          <p className="text-lg text-black/60 dark:text-white/50">{publicPath.description}</p>
        )}
      </header>

      {items.length === 0 ? (
        <p className="text-black/45 dark:text-white/30 text-sm">No published content yet.</p>
      ) : (
        <div className="space-y-6">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} href={`${basePath}${publicPath.fullPath}/${item.slug}`} />
          ))}
        </div>
      )}
    </div>
  );
}

function ItemCard({ item, href }: { item: PublicItemCard; href: string }) {
  const title = item.publicTitle ?? item.slug;
  const { blogPostPayload } = item;

  return (
    <a
      href={href}
      className="group flex flex-col gap-3 rounded-xl border border-black/8 dark:border-white/8 bg-black/3 dark:bg-white/3 p-6 hover:border-black/15 dark:hover:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
    >
      {blogPostPayload?.coverImageUrl && (
        <div
          className="w-full h-40 rounded-lg overflow-hidden bg-black/5 dark:bg-white/5"
          style={{
            backgroundImage: `url(${blogPostPayload.coverImageUrl})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}

      <div>
        <p className="text-[11px] uppercase tracking-wider text-black/45 dark:text-white/30 mb-1.5">
          {item.payloadType.replace(/_/g, " ")}
        </p>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white group-hover:text-black/90 dark:group-hover:text-white/90 leading-snug">
          {title}
        </h2>
        {blogPostPayload?.excerpt && (
          <p className="mt-1.5 text-sm text-black/60 dark:text-white/50 line-clamp-2 leading-relaxed">
            {blogPostPayload.excerpt}
          </p>
        )}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        {item.firstPublishedAt && (
          <time
            dateTime={item.firstPublishedAt.toISOString()}
            className="text-xs text-black/45 dark:text-white/30"
          >
            {item.firstPublishedAt.toLocaleDateString("en-US", {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
          </time>
        )}
        {item.publicTags.map((tag) => (
          <span
            key={tag}
            className="px-2 py-0.5 rounded-full text-[11px] bg-black/8 dark:bg-white/8 text-black/55 dark:text-white/40 border border-black/8 dark:border-white/8"
          >
            {tag}
          </span>
        ))}
      </div>
    </a>
  );
}
