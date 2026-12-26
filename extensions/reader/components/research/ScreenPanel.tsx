"use client";

/**
 * Screening (RESEARCH-READER-PLAN.md §8): the user's inclusion criteria →
 * include / exclude / maybe on each result, with a reason, through the
 * "research-screen" model route. Marks on cards — proposals to read; hiding
 * excluded results is the user's own toggle.
 */

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { researchApi } from "../../lib/research-api";
import { useResearchStore } from "../../state/research-store";

export function ScreenPanel() {
  const works = useResearchStore((state) => state.works);
  const verdicts = useResearchStore((state) => state.verdicts);
  const saved = useResearchStore((state) => state.screenCriteria);
  const setVerdicts = useResearchStore((state) => state.setVerdicts);
  const hideExcluded = useResearchStore((state) => state.hideExcluded);
  const setHideExcluded = useResearchStore((state) => state.setHideExcluded);
  const [criteria, setCriteria] = useState(saved);
  const [busy, setBusy] = useState(false);

  const counts = Object.values(verdicts).reduce<Record<string, number>>((acc, entry) => ({ ...acc, [entry.verdict]: (acc[entry.verdict] ?? 0) + 1 }), {});
  const screened = works.filter((work) => verdicts[work.key]).length;

  return (
    <div className="space-y-1.5 border-t border-black/10 pt-2.5 dark:border-white/10">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Screen results</span>
      <div className="flex gap-1.5">
        <input
          value={criteria}
          onChange={(event) => setCriteria(event.target.value)}
          placeholder="Criteria — “randomized trials in adults over 65, not animal studies”"
          className="h-8 min-w-0 flex-1 rounded-md border border-black/10 bg-[var(--surface-input)] px-2 text-xs placeholder:text-muted-foreground dark:border-white/10"
        />
        <button
          type="button"
          disabled={busy || criteria.trim().length < 5 || !works.length}
          title={works.length ? "Mark each result include / exclude / maybe from its title and abstract" : "Search first"}
          onClick={async () => {
            setBusy(true);
            try {
              // The results not yet screened against these criteria, 40 at a time.
              const todo = (criteria === saved ? works.filter((work) => !verdicts[work.key]) : works).slice(0, 40);
              if (!todo.length) return;
              const result = await researchApi.screen(
                criteria,
                todo.map((work) => ({ key: work.key, title: work.title, abstract: work.tldr ?? work.abstract, year: work.year, type: work.type, venue: work.venue }))
              );
              setVerdicts(criteria, result.verdicts);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Screening failed");
            } finally {
              setBusy(false);
            }
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-black/10 px-2.5 text-xs disabled:opacity-50 dark:border-white/10"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {screened && criteria === saved && screened < works.length ? "Screen the rest" : "Screen"}
        </button>
      </div>
      {screened > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span>
            {counts.include ?? 0} include · {counts.exclude ?? 0} exclude · {counts.maybe ?? 0} maybe — proposals from titles and abstracts; check them.
          </span>
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" checked={hideExcluded} onChange={(event) => setHideExcluded(event.target.checked)} />
            Hide excluded
          </label>
        </div>
      )}
    </div>
  );
}
