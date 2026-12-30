/** The title of a front page or a section page, drawn the theme's way. */
import type { ArticleRow } from "@/lib/domain/publishing/site-listing";
import { RINGS_CENTER, ringPath, ringRadii } from "@/lib/domain/publishing/themes/rings";
import type { ThemeId } from "@/lib/domain/publishing/themes/types";
import { Emblem, RingMark } from "./Art";
import { monthAndYear, plural, shortDate } from "./format";
import { RingsHero } from "./RingsHero";

export function FrontHero({
  theme,
  name,
  tagline,
  since,
  rings,
  total,
}: {
  theme: ThemeId;
  name: string;
  tagline: string;
  /** When the first article went out. */
  since: Date | null;
  /** Oldest first; only Growth Rings draws them. */
  rings: ArticleRow[];
  total: number;
}) {
  if (theme === "growth-rings") {
    const radii = ringRadii(rings.map((article) => article.minutes ?? 3));
    const outline = (r: number) => ringPath(RINGS_CENTER.x, RINGS_CENTER.y, r);
    const drawn = rings.length < total ? `the latest ${rings.length} as rings` : "one ring each";
    return (
      <RingsHero
        name={name}
        tagline={tagline}
        caption={`${plural(total, "article")}${since ? ` since ${monthAndYear(since)}` : ""}, ${drawn}, the oldest at the center.`}
        rings={rings.map((article, i) => ({
          id: article.id,
          href: article.href,
          title: article.title,
          note: [article.section, article.date && shortDate(article.date)].filter(Boolean).join(", "),
          d: outline(radii[i]),
        }))}
        bark={outline((radii.at(-1) ?? 0) + 18)}
      />
    );
  }
  if (theme === "thinketh") {
    return (
      <div className="pub-hero pub-hero--emblem">
        <div className="pub-stage">
          <Emblem size="hero" />
        </div>
        <h1 className="pub-title">
          <span className="pub-gild">{name}</span>
        </h1>
        {tagline ? <p className="pub-lede">{tagline}</p> : null}
        {since ? <p className="pub-since">Tended since {monthAndYear(since)}</p> : null}
      </div>
    );
  }
  return (
    <div className="pub-hero">
      <h1 className="pub-title">{name}</h1>
      {tagline ? <p className="pub-lede">{tagline}</p> : null}
    </div>
  );
}

export function SectionHead({
  theme,
  title,
  about,
  articles,
}: {
  theme: ThemeId;
  title: string;
  about: string | null | undefined;
  articles: number;
}) {
  return (
    <header className="pub-head">
      {theme === "thinketh" ? <Emblem size="head" letter={title.trim().charAt(0).toUpperCase()} /> : null}
      <div>
        <h1 className="pub-title">
          <span className="pub-gild">{title}</span>
        </h1>
        {about ? <p className="pub-lede">{about}</p> : null}
      </div>
      {theme === "growth-rings" ? <RingMark articles={articles} /> : null}
    </header>
  );
}
