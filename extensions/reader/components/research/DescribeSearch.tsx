"use client";

/**
 * "Describe it": a plain-English request → the scope and the box's fielded
 * query, through the user's "research-query" model route
 * (app/api/reader/research/plain). It fills the box — the user sees and can
 * edit exactly what will be searched — and runs the search.
 */

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { researchApi } from "../../lib/research-api";
import { runResearchSearch } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";

export function DescribeSearch() {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = useResearchStore((state) => state.scope);
  const setScope = useResearchStore((state) => state.setScope);
  const setText = useResearchStore((state) => state.setText);

  const submit = async () => {
    const text = draft.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    try {
      const result = await researchApi.plainQuery(text, scope);
      setScope(result.scope);
      setText(result.query);
      if (result.note) toast.info(result.note);
      void runResearchSearch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't turn that into a search");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Sparkles className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Describe it — “recent trials on statin side effects in older adults”"
          className="h-8 w-full rounded-md border border-black/10 bg-[var(--surface-input)] pl-7 pr-2 text-xs placeholder:text-muted-foreground dark:border-white/10"
        />
      </div>
      <button
        type="submit"
        disabled={busy || draft.trim().length < 3}
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-black/10 px-2.5 text-xs disabled:opacity-50 dark:border-white/10"
        title="Turn this into filters and search"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        Fill in
      </button>
    </form>
  );
}
