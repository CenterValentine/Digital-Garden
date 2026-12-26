"use client";

/**
 * "Save to Zotero" (RESEARCH-READER-PLAN.md §7.4): create a saved Work as a
 * new item in a chosen Zotero collection. Create-only — the one write that
 * can't conflict with Zotero being the source of truth. Afterwards the next
 * sync recognises the item as this same node.
 */

import { useState } from "react";
import { BookmarkPlus, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { researchApi } from "../../lib/research-api";

type Collection = { key: string; name: string; parent: string | null };

/** Collections as an indented list, parents before children. */
function ordered(collections: Collection[]): Array<Collection & { depth: number }> {
  const out: Array<Collection & { depth: number }> = [];
  const walk = (parent: string | null, depth: number) => {
    for (const collection of collections.filter((candidate) => candidate.parent === parent).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ ...collection, depth });
      if (depth < 8) walk(collection.key, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function SaveToZotero({ contentId, alreadyInZotero }: { contentId: string; alreadyInZotero: boolean }) {
  const [collections, setCollections] = useState<Array<Collection & { depth: number }> | null>(null);
  const [choice, setChoice] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [savedUrl, setSavedUrl] = useState<string | null>(null);

  if (alreadyInZotero || savedUrl) {
    return (
      <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" /> In your Zotero library
        {savedUrl && (
          <a href={savedUrl} target="_blank" rel="noreferrer" className="underline">
            open it there
          </a>
        )}
      </p>
    );
  }

  if (!collections) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setCollections(ordered((await researchApi.zoteroCollections()).collections));
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Couldn't reach Zotero");
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex h-7 items-center gap-1.5 rounded border border-black/10 px-2.5 text-[11px] hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <BookmarkPlus className="h-3 w-3" />} Save to Zotero…
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label="Zotero collection"
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
        className="h-7 max-w-[60%] rounded border border-black/10 bg-[var(--surface-input)] px-1.5 text-[11px] dark:border-white/10"
      >
        <option value="">My Library (no collection)</option>
        {collections.map((collection) => (
          <option key={collection.key} value={collection.key}>
            {"  ".repeat(collection.depth)}
            {collection.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await researchApi.saveToZotero(contentId, choice || null);
            setSavedUrl(result.url);
            toast.success("Saved to Zotero");
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Zotero didn't take it");
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex h-7 items-center gap-1 rounded bg-primary-fill px-2.5 text-[11px] font-medium text-primary-foreground disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Save
      </button>
      <button type="button" onClick={() => setCollections(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
        Cancel
      </button>
    </div>
  );
}
