"use client";

/**
 * The site as a tree, with whatever is being placed drawn where it will land.
 * A preview you can also click: choosing a row says "inside this".
 */

import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/core/utils";
import { absoluteAddress, displayAddress } from "../../lib/client-api";
import type { SiteMapSection, SiteMapSite } from "../../lib/site-map";

export interface MapGhost {
  title: string;
  slug: string;
  tag?: string;
}

interface LocationMapProps {
  sites: readonly SiteMapSite[];
  /** Where it goes now. Null until a place is chosen. */
  selected: { siteId: string; parentId: string | null } | null;
  onSelect: (siteId: string, parentId: string | null) => void;
  /** What is being placed, each inside the one before. */
  ghosts: readonly MapGhost[];
  /** A section being moved: drawn as the last ghost, with its contents, not where it was. */
  moving?: SiteMapSection;
  /** An article being moved, left out of the list where it was. */
  movingArticleId?: string;
}

const listCls = "ml-2 border-l border-border pl-1 @sm:ml-3 @sm:pl-2";
/** In a narrow panel names need the room; the path field shows the rest. */
const slugCls = "hidden max-w-[55%] truncate font-mono text-xs @sm:inline";
const rowCls = "flex w-full items-baseline gap-3 rounded-md px-2 py-1 text-left text-sm";

export function LocationMap(props: LocationMapProps) {
  const { sites, selected } = props;
  const headingId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const place = selected && `${selected.siteId}/${selected.parentId ?? ""}`;

  // Typing can choose a row that is out of view. Scroll this box only:
  // scrollIntoView would also move the panels around it.
  useEffect(() => {
    const box = boxRef.current;
    const row = box?.querySelector<HTMLElement>("[aria-current=true]");
    if (!box || !row) return;
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 0 || top > box.clientHeight - 72) box.scrollTop += top - box.clientHeight / 3;
  }, [place]);

  return (
    <section aria-labelledby={headingId} className="@container min-w-0">
      <h3 id={headingId} className="mb-2 text-xs font-semibold text-ink-muted">
        Location
      </h3>
      <div ref={boxRef} className="max-h-64 space-y-3 overflow-y-auto p-0.5 md:max-h-[55vh]">
        {sites.map((site) => {
          const here = selected?.siteId === site.id && selected.parentId === null;
          return (
            <div key={site.id}>
              <Row
                title={site.name}
                detail={displayAddress(absoluteAddress(site.publicUrl ?? "")).replace(/\/$/, "")}
                selected={here}
                strong
                onClick={() => props.onSelect(site.id, null)}
              />
              <Level {...props} site={site} sections={site.sections} here={here} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Row(props: {
  title: string;
  detail: string;
  selected: boolean;
  strong?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={props.selected ? "true" : undefined}
      onClick={props.onClick}
      className={cn(
        rowCls,
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        props.selected ? "surface-selected" : "text-ink hover:bg-wash-1",
        props.strong && "font-medium",
      )}
    >
      <span className="min-w-0 flex-1 truncate" title={props.title}>{props.title}</span>
      <span className={cn(slugCls, "text-ink-muted")}>{props.detail}</span>
    </button>
  );
}

function StillRow({ title, slug, tag, isNew }: MapGhost & { isNew?: boolean }) {
  return (
    <div className={cn(rowCls, isNew ? "font-medium text-ink-accent" : "text-ink-muted")}>
      <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
      {tag && <span className="shrink-0 rounded-full border border-current px-1.5 text-[11px]">{tag}</span>}
      <span className={slugCls}>/{slug || "…"}</span>
    </div>
  );
}

/** Everything directly inside a site or a section, with the ghosts when it is the chosen one. */
function Level(
  props: LocationMapProps & {
    site: SiteMapSite;
    section?: SiteMapSection;
    sections: readonly SiteMapSection[];
    here: boolean;
  },
) {
  const { site, section, here, ghosts, moving, selected } = props;
  const sections = props.sections.filter((s) => s.id !== moving?.id);
  const articles = here
    ? (section?.articles ?? []).filter((a) => a.state === "published" && a.id !== props.movingArticleId)
    : [];
  if (sections.length === 0 && articles.length === 0 && !(here && ghosts.length > 0)) return null;

  return (
    <ul className={listCls}>
      {/* First, so it is in view under the row that was chosen. */}
      {here && ghosts.length > 0 && <Ghosts ghosts={ghosts} moving={moving} />}
      {sections.map((inner) => {
        const chosen = selected?.siteId === site.id && selected.parentId === inner.id;
        return (
          <li key={inner.id}>
            <Row
              title={inner.title}
              detail={`/${inner.slug}`}
              selected={chosen}
              onClick={() => props.onSelect(site.id, inner.id)}
            />
            <Level {...props} section={inner} sections={inner.sections} here={chosen} />
          </li>
        );
      })}
      {articles.map((a) => (
        <li key={a.id}>
          <StillRow title={a.title} slug={a.slug} />
        </li>
      ))}
    </ul>
  );
}

function Ghosts({ ghosts, moving }: { ghosts: readonly MapGhost[]; moving?: SiteMapSection }) {
  const [first, ...rest] = ghosts;
  if (!first) return null;
  const inside = rest.length > 0 ? null : moving?.sections;
  return (
    <li>
      <StillRow {...first} isNew />
      {rest.length > 0 && (
        <ul className={listCls}>
          <Ghosts ghosts={rest} moving={moving} />
        </ul>
      )}
      {inside && inside.length > 0 && <Contents sections={inside} />}
    </li>
  );
}

/** What moves along with a section. */
function Contents({ sections }: { sections: readonly SiteMapSection[] }) {
  return (
    <ul className={listCls}>
      {sections.map((s) => (
        <li key={s.id}>
          <StillRow title={s.title} slug={s.slug} />
          {s.sections.length > 0 && <Contents sections={s.sections} />}
        </li>
      ))}
    </ul>
  );
}
