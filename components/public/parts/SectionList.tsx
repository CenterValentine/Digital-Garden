/** Sections: rows in Classic, medallions in Thinketh, ring marks in Growth Rings. */
import type { SectionRow } from "@/lib/domain/publishing/site-listing";
import type { ThemeId } from "@/lib/domain/publishing/themes/types";
import { Emblem, RingMark } from "./Art";
import { plural } from "./format";

/** A section that only holds sections shouldn't read as empty. */
const count = (section: SectionRow) =>
  section.articles === 0 && section.sections > 0
    ? plural(section.sections, "section")
    : plural(section.articles, "article");

export function SectionList({ sections, theme }: { sections: SectionRow[]; theme: ThemeId }) {
  return (
    <div className="pub-secs">
      {sections.map((section) => (
        <a key={section.id} className="pub-sec" href={section.href}>
          {theme === "thinketh" ? <Emblem size="medallion" letter={section.title.trim().charAt(0).toUpperCase()} /> : null}
          {theme === "growth-rings" ? <RingMark articles={section.articles} /> : null}
          <span className="pub-sec-text">
            <h3>{section.title}</h3>
            {section.about ? <p>{section.about}</p> : null}
          </span>
          <span className="pub-sec-count">{count(section)}</span>
        </a>
      ))}
    </div>
  );
}
