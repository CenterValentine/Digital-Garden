"use client";

/**
 * Growth Rings' title and art: every article is a ring you can point at. The
 * outlines are worked out on the server; this only names the one in hand and
 * lights its row in the list below.
 */
import { useEffect, useState } from "react";

export interface Ring {
  id: string;
  href: string;
  title: string;
  note: string;
  d: string;
}

export function RingsHero({
  name,
  tagline,
  caption,
  rings,
  bark,
}: {
  name: string;
  tagline: string;
  /** Says what the rings are, when none is in hand. */
  caption: string;
  rings: Ring[];
  /** The rim outside the newest ring. */
  bark: string;
}) {
  const [held, setHeld] = useState<Ring | null>(null);

  useEffect(() => {
    const rows = (id?: string) => {
      document.querySelectorAll<HTMLElement>("[data-article]").forEach((row) => {
        row.toggleAttribute("data-on", row.dataset.article === id);
      });
    };
    rows(held?.id);
    return () => rows();
  }, [held]);

  return (
    <div className="pub-hero pub-hero--rings">
      <div className="pub-hero-text">
        <h1 className="pub-title">{name}</h1>
        {tagline ? <p className="pub-lede">{tagline}</p> : null}
        {rings.length ? (
          <p className="pub-ringnote" aria-live="polite">
            {held ? (
              <>
                <b>{held.title}</b>
                {held.note}
              </>
            ) : (
              caption
            )}
          </p>
        ) : null}
      </div>
      {rings.length ? (
        <svg className="pub-rings" viewBox="0 0 700 700" role="group" aria-label="One ring for each article">
          {rings.map((ring, i) => (
            <a
              key={ring.id}
              href={ring.href}
              aria-label={`${ring.title}, ${ring.note}`}
              data-on={held?.id === ring.id || undefined}
              onPointerEnter={() => setHeld(ring)}
              onPointerLeave={() => setHeld(null)}
              onFocus={() => setHeld(ring)}
              onBlur={() => setHeld(null)}
            >
              <path className="pub-ring" pathLength={1} d={ring.d} style={{ animationDelay: `${i * 90}ms` }} />
              <path className="pub-ring-hit" d={ring.d} />
            </a>
          ))}
          <path className="pub-bark" d={bark} />
          <circle className="pub-pith" cx="332" cy="368" r="6" />
        </svg>
      ) : null}
    </div>
  );
}
