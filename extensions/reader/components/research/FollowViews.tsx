"use client";

/**
 * Following (RESEARCH-READER-PLAN.md §2.3): a followed search's page, and
 * "Follow new citations" on a saved paper. A follow is checked when opened
 * (if it hasn't been in the last hour) and daily by the cron; what's new
 * stays listed until "Mark seen".
 */

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Check, ExternalLink, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import { researchScope } from "@/lib/domain/research/scopes";
import { READER_RESEARCH_CONTENT_ID } from "../../manifest";
import { researchApi, type FollowDto, type FollowWorkLite } from "../../lib/research-api";
import { addWorkToFolder } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";
import { useContentStore } from "@/state/content-store";

const glass1 = getSurfaceStyles("glass-1");
const HOUR = 3_600_000;

function useFollow(contentId: string) {
  const [follow, setFollow] = useState<FollowDto | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setFollow((await researchApi.checkFollow(contentId)).follow);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't check");
    } finally {
      setChecking(false);
    }
  }, [contentId]);

  useEffect(() => {
    let cancelled = false;
    void researchApi
      .follow(contentId)
      .then(({ follow: loaded }) => {
        if (cancelled) return;
        setFollow(loaded);
        // Opened: look again unless it was checked within the hour.
        if (loaded && (!loaded.lastCheckedAt || Date.now() - Date.parse(loaded.lastCheckedAt) > HOUR)) void check();
      })
      .catch(() => !cancelled && setFollow(null));
    return () => {
      cancelled = true;
    };
  }, [contentId, check]);

  return { follow, setFollow, checking, check };
}

function LiteRow({ work }: { work: FollowWorkLite }) {
  const [added, setAdded] = useState(false);
  return (
    <li style={{ background: glass1.background, border: glass1.border }} className="rounded-md px-3 py-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-xs font-medium leading-snug">{work.title}</p>
          <p className="truncate text-[11px] text-muted-foreground">{[work.year, work.authors, work.venue].filter(Boolean).join(" · ")}</p>
        </div>
        {work.landingUrl && (
          <a href={work.landingUrl} target="_blank" rel="noreferrer" title="Open at the source" className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground">
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
        <button
          type="button"
          disabled={added}
          title="Add where the tree points"
          onClick={async () => setAdded(Boolean(await addWorkToFolder({ key: work.key, title: work.title })))}
          className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground disabled:text-emerald-600"
        >
          {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
        </button>
      </div>
    </li>
  );
}

function NewList({ follow, onSeen }: { follow: FollowDto; onSeen: (next: FollowDto) => void }) {
  if (!follow.newCount) {
    return (
      <p className="text-xs text-muted-foreground">
        Nothing new{follow.lastCheckedAt ? ` since ${new Date(follow.lastCheckedAt).toLocaleString()}` : ""}.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium">{follow.newCount} new</span>
        <button
          type="button"
          onClick={async () => onSeen((await researchApi.seenFollow(follow.contentId)).follow)}
          className="text-[11px] text-muted-foreground underline-offset-2 hover:underline"
        >
          Mark seen
        </button>
      </div>
      <ul className="space-y-1.5">
        {follow.latest.map((work) => (
          <LiteRow key={work.key} work={work} />
        ))}
      </ul>
    </div>
  );
}

/** The page of a followed-search node. */
export function ResearchFollowViewer({ contentId }: { contentId: string }) {
  const { follow, setFollow, checking, check } = useFollow(contentId);
  if (follow === undefined) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }
  if (!follow) {
    return <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">This search isn&apos;t followed any more.</div>;
  }
  const scope = researchScope(follow.scopeId ?? "scholarly");
  return (
    <div className="mx-auto h-full max-w-3xl space-y-4 overflow-auto p-6">
      <header className="space-y-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">Following a search</p>
        <h1 className="font-serif text-xl font-semibold">{follow.text}</h1>
        <p className="text-xs text-muted-foreground">
          In {scope?.label ?? follow.scopeId} · checked {follow.lastCheckedAt ? new Date(follow.lastCheckedAt).toLocaleString() : "never"} · daily, and whenever you open this
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" disabled={checking} onClick={() => void check()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-60">
            {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Check now
          </button>
          <button
            type="button"
            onClick={() => {
              const store = useResearchStore.getState();
              if (follow.scopeId) store.setScope(follow.scopeId);
              store.setText(follow.text ?? "");
              useContentStore.getState().setSelectedContentId(READER_RESEARCH_CONTENT_ID, { title: "Research", contentType: "reader", pin: true });
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/10 px-3 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            <Search className="h-3.5 w-3.5" /> Open in Research
          </button>
          <button
            type="button"
            onClick={async () => {
              await researchApi.unfollow(contentId);
              setFollow(null);
              toast.success("Stopped following — delete this item to remove it");
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs text-muted-foreground hover:text-foreground"
          >
            <BellOff className="h-3.5 w-3.5" /> Stop following
          </button>
        </div>
      </header>
      <NewList follow={follow} onSeen={setFollow} />
    </div>
  );
}

/** "Follow new citations" in a saved paper's Work panel. */
export function FollowCitations({ contentId }: { contentId: string }) {
  const { follow, setFollow, checking } = useFollow(contentId);
  const [busy, setBusy] = useState(false);
  if (follow === undefined) return null;
  if (!follow) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setFollow(await researchApi.followCitations(contentId));
            toast.success("Following new citations of this paper");
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Couldn't follow it");
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex h-7 items-center gap-1.5 rounded border border-black/10 px-2.5 text-[11px] hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Bell className="h-3 w-3" />} Follow new citations
      </button>
    );
  }
  return (
    <section className="space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <Bell className="h-3.5 w-3.5 text-primary" />
        <span className="font-semibold">Following new citations</span>
        {checking && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
        <button
          type="button"
          onClick={async () => {
            await researchApi.unfollow(contentId);
            setFollow(null);
          }}
          className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
        >
          Stop
        </button>
      </div>
      <NewList follow={follow} onSeen={setFollow} />
    </section>
  );
}
