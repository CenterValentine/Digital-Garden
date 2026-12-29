/**
 * The list on a front page and on a directory page. One markup; a theme's
 * arrangement (cards, list, magazine, index) restyles it in CSS.
 */
import type { CSSProperties } from "react";

export interface Entry {
  key: string;
  href: string;
  title: string;
  intro?: string | null;
  /** What sort of thing it is, or the section it came from. */
  kind?: string;
  date?: Date | null;
  tags?: string[];
  cover?: CSSProperties;
  /** For a section: how much is in it. */
  count?: string;
}

export function EntryList({
  entries,
  compact = false,
  items = false,
}: {
  entries: Entry[];
  compact?: boolean;
  /** Articles, which the magazine arrangement lays out. Sections don't. */
  items?: boolean;
}) {
  const list = ["pub-list", compact && "pub-list--compact", items && "pub-list--items"].filter(Boolean).join(" ");
  return (
    <div className={list}>
      {entries.map((entry) => (
        <EntryCard key={entry.key} entry={entry} compact={compact} />
      ))}
    </div>
  );
}

function EntryCard({ entry, compact }: { entry: Entry; compact: boolean }) {
  const counted = entry.count !== undefined;
  const meta = entry.date || entry.tags?.length;
  return (
    <a
      href={entry.href}
      className={["pub-entry", compact && "pub-entry--compact", counted && "pub-entry--counted"].filter(Boolean).join(" ")}
    >
      {entry.cover ? <div className="pub-entry-cover" style={entry.cover} /> : null}

      <div className="min-w-0">
        {entry.kind && !compact ? <p className="pub-entry-kind">{entry.kind}</p> : null}
        <h3 className="pub-entry-title">{entry.title}</h3>
        {entry.intro ? <p className="pub-entry-intro">{entry.intro}</p> : null}
        {entry.kind && compact ? <p className="pub-entry-intro">{entry.kind}</p> : null}
      </div>

      {counted ? <span className="pub-entry-count">{entry.count}</span> : null}

      {meta ? (
        <div className="pub-entry-meta">
          {entry.date ? (
            <time dateTime={entry.date.toISOString()}>
              {entry.date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
            </time>
          ) : null}
          {entry.tags?.map((tag) => (
            <span key={tag} className="pub-tag">{tag}</span>
          ))}
        </div>
      ) : null}
    </a>
  );
}
