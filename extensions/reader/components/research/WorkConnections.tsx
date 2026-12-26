"use client";

/**
 * A Work's connections in the sidebar Work view (RESEARCH-READER-PLAN §2.3):
 * References · Cited by · Related, loaded when a tab is first opened, paged
 * with "More". Each row says whether you already have it (Open) and adds it
 * where the file tree points (Add — another copy when you already have it).
 */

import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Plus } from "lucide-react";
import type { SavedWorkRef, Work } from "@/lib/domain/research/types";
import { researchSource } from "@/lib/domain/research/sources";
import { researchApi } from "../../lib/research-api";
import { addWorkToFolder, openSavedRef, savedWhere } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";
import { authorLine, typeLabel } from "./work-labels";

type Kind = "references" | "citedBy" | "related";

const TABS: Array<{ kind: Kind; label: string }> = [
  { kind: "references", label: "References" },
  { kind: "citedBy", label: "Cited by" },
  { kind: "related", label: "Related" },
];

interface TabState {
  works: Work[];
  next: string | null;
  source: string | null;
  total: number | null;
  loading: boolean;
  error: string | null;
}

const EMPTY: TabState = { works: [], next: null, source: null, total: null, loading: false, error: null };

export function WorkConnections({ work }: { work: Work }) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [tabs, setTabs] = useState<Record<Kind, TabState>>({ references: EMPTY, citedBy: EMPTY, related: EMPTY });
  const saved = useResearchStore((state) => state.saved);
  const receiveSaved = useResearchStore((state) => state.receiveSaved);

  const load = useCallback(
    async (which: Kind, more: boolean) => {
      setTabs((current) => ({ ...current, [which]: { ...current[which], loading: true, error: null } }));
      try {
        const previous = more ? tabs[which] : EMPTY;
        const page = await researchApi.connections(work.key, which, more ? { cursor: previous.next, source: previous.source } : {});
        receiveSaved(page.saved);
        setTabs((current) => ({
          ...current,
          [which]: {
            works: more ? [...current[which].works, ...page.works] : page.works,
            next: page.next,
            source: page.source,
            total: page.total,
            loading: false,
            error: null,
          },
        }));
      } catch (error) {
        setTabs((current) => ({
          ...current,
          [which]: { ...current[which], loading: false, error: error instanceof Error ? error.message : "Couldn't load these" },
        }));
      }
    },
    [receiveSaved, tabs, work.key]
  );

  // A different Work: start over.
  useEffect(() => {
    setKind(null);
    setTabs({ references: EMPTY, citedBy: EMPTY, related: EMPTY });
  }, [work.key]);

  const open = (which: Kind) => {
    setKind(which === kind ? null : which);
    if (which !== kind && !tabs[which].works.length && !tabs[which].loading) void load(which, false);
  };

  const state = kind ? tabs[kind] : null;
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-1">
        {TABS.map((tab) => {
          const count =
            tab.kind === "references" ? work.referenceCount : tab.kind === "citedBy" ? work.citedByCount : null;
          return (
            <button
              key={tab.kind}
              type="button"
              aria-pressed={kind === tab.kind}
              onClick={() => open(tab.kind)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                kind === tab.kind
                  ? "border-primary/50 bg-primary-fill/10 text-primary"
                  : "border-black/10 text-muted-foreground hover:text-foreground dark:border-white/10"
              }`}
            >
              {tab.label}
              {count ? <span className="ml-1 tabular-nums opacity-70">{count.toLocaleString()}</span> : null}
            </button>
          );
        })}
      </div>
      {state && (
        <div className="space-y-1">
          {state.error && <p className="text-[11px] text-amber-600 dark:text-amber-400">{state.error}</p>}
          {!state.loading && !state.error && state.works.length === 0 && (
            <p className="text-[11px] text-muted-foreground">Nothing listed by the sources.</p>
          )}
          <ul className="space-y-1">
            {state.works.map((item) => (
              <ConnectionRow key={`${kind}:${item.key}`} work={item} refs={saved[item.key] ?? []} />
            ))}
          </ul>
          {state.loading && (
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Loading…
            </p>
          )}
          {!state.loading && state.next && (
            <button type="button" onClick={() => void load(kind!, true)} className="w-full rounded border border-black/10 py-1 text-[11px] text-muted-foreground hover:text-foreground dark:border-white/10">
              More
            </button>
          )}
          {state.source && (
            <p className="text-[10px] text-muted-foreground">From {researchSource(state.source)?.label ?? state.source}</p>
          )}
        </div>
      )}
    </section>
  );
}

function ConnectionRow({ work, refs }: { work: Work; refs: SavedWorkRef[] }) {
  const link = work.landingUrl ?? (work.identifiers.doi?.[0] ? `https://doi.org/${work.identifiers.doi[0]}` : null);
  return (
    <li className="rounded-md border border-black/5 px-2 py-1.5 dark:border-white/10">
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-xs font-medium leading-snug">{work.title}</p>
          <p className="truncate text-[10px] text-muted-foreground">
            {[typeLabel(work.type), work.year, authorLine(work, 2), work.venue].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {link && (
            <a href={link} target="_blank" rel="noreferrer" title="Open at the source" className="rounded p-1 text-muted-foreground hover:text-foreground">
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {refs.length > 0 && (
            <button
              type="button"
              title={`Already in ${savedWhere(refs)} — open it`}
              onClick={() => openSavedRef(refs[0], work.title)}
              className="rounded p-1 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"
            >
              <Check className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            title={refs.length ? "Add another copy where the tree points" : "Add where the tree points"}
            onClick={() => void addWorkToFolder(work, { again: refs.length > 0 })}
            className="rounded p-1 text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>
    </li>
  );
}
