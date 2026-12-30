/**
 * Articles as rows, with the newest set larger. One markup for every theme;
 * published-theme.css lays the title, date and note out differently.
 */
import Link from "next/link";
import type { ArticlePage, ArticleRow } from "@/lib/domain/publishing/site-listing";
import { longDate, plural, shortDate } from "./format";

const note = (article: ArticleRow, show: "section" | "minutes") =>
  show === "section" ? article.section : article.minutes ? plural(article.minutes, "minute") : "";

export function ArticleRows({ articles, show }: { articles: ArticleRow[]; show: "section" | "minutes" }) {
  return (
    <div className="pub-rows">
      {articles.map((article) => (
        <a key={article.id} className="pub-row" href={article.href} data-article={article.id}>
          <span className="pub-row-title">{article.title}</span>
          <span className="pub-row-leader" aria-hidden />
          {article.date ? (
            <time className="pub-row-date" dateTime={article.date.toISOString()}>
              {shortDate(article.date)}
            </time>
          ) : null}
          <span className="pub-row-note">{note(article, show)}</span>
        </a>
      ))}
    </div>
  );
}

export function Newest({ article }: { article: ArticleRow }) {
  return (
    <a className="pub-newest" href={article.href}>
      {article.cover ? <span className="pub-newest-cover" style={article.cover} /> : null}
      <h3>
        <span className="pub-gild">{article.title}</span>
      </h3>
      {article.intro ? <p>{article.intro}</p> : null}
      <span className="pub-newest-meta">
        <span>{article.section}</span>
        {article.date ? <time dateTime={article.date.toISOString()}>{longDate(article.date)}</time> : null}
        {article.minutes ? <span>{plural(article.minutes, "minute")}</span> : null}
      </span>
    </a>
  );
}

/** Newer and older, with numbers. Page 1 is the plain address. */
export function Pager({ list, here }: { list: ArticlePage; here: string }) {
  const { page, pages, total } = list;
  if (pages < 2) return null;
  const at = (n: number) => (n === 1 ? here : `${here}?page=${n}`);
  // The ends and the pages beside this one; the gaps between are dots.
  const numbers = Array.from({ length: pages }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === pages || Math.abs(n - page) <= 1,
  );
  const step = (n: number, label: string) =>
    n >= 1 && n <= pages ? (
      <Link className="pub-pager-step" href={at(n)} scroll={false}>
        {label}
      </Link>
    ) : (
      <span className="pub-pager-step pub-pager-off" aria-hidden>
        {label}
      </span>
    );
  return (
    <nav className="pub-pager" aria-label="Pages">
      <span className="pub-pager-count">
        Page {page} of {pages}, {plural(total, "article")}
      </span>
      <span className="pub-pager-links">
        {step(page - 1, "Newer")}
        <span className="pub-pager-numbers">
          {numbers.map((n, i) => (
            <span key={n}>
              {i > 0 && n - numbers[i - 1] > 1 ? <span className="pub-pager-gap">…</span> : null}
              <Link href={at(n)} scroll={false} aria-current={n === page ? "page" : undefined}>
                {n}
              </Link>
            </span>
          ))}
        </span>
        {step(page + 1, "Older")}
      </span>
    </nav>
  );
}
