"use client";

/**
 * The site map: each site by its address, its sections, and what is live in
 * them. A section's details open in the right sidebar; an article opens its note.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { absoluteAddress, displayAddress } from "../../lib/client-api";
import type { SiteMapSite } from "../../lib/site-map";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";
import { SectionRow } from "./SectionRow";

export function PublishingViewMode() {
  const sites = usePublishTreeStore((s) => s.sites);
  const failed = usePublishTreeStore((s) => s.failed);
  const load = usePublishTreeStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-(--edge) px-3 py-2">
        <p className="text-xs uppercase tracking-[0.18em] text-ink-muted">Publishing</p>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded p-1 text-ink-muted hover:bg-wash-1"
          title="Refresh"
          aria-label="Refresh"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {failed && (
          <p role="alert" className="px-3 py-2 text-xs text-ink-danger">
            Your sites couldn&apos;t be loaded.{" "}
            <button type="button" className="underline" onClick={() => void load()}>
              Try again
            </button>
          </p>
        )}
        {sites === null && !failed && (
          <p className="flex items-center gap-2 px-3 py-4 text-xs text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your sites…
          </p>
        )}
        {sites?.length === 0 && (
          <p className="px-3 py-4 text-xs text-ink-muted">
            You don&apos;t have a site yet.{" "}
            <Link href="/settings/sites" className="underline">
              Create one
            </Link>
          </p>
        )}
        {sites?.map((site) => <SiteBlock key={site.id} site={site} />)}
      </div>
    </div>
  );
}

function SiteBlock({ site }: { site: SiteMapSite }) {
  const [creating, setCreating] = useState(false);
  const url = absoluteAddress(site.publicUrl ?? "");

  return (
    <section className="pt-3" aria-label={site.name}>
      {creating && <CreatePublicPathDialog site={site} onClose={() => setCreating(false)} />}
      <div className="px-3 pb-1">
        <div className="flex items-baseline justify-between gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 truncate text-sm font-medium text-ink hover:underline"
            title={`Open ${displayAddress(url)}`}
          >
            {displayAddress(url).replace(/\/$/, "")}
          </a>
          {site.connected && (
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-ink-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden /> Connected
            </span>
          )}
        </div>
        <p className="truncate text-[11px] text-ink-muted">{site.name}</p>
        {site.pendingHosts.map((host) => (
          <p key={host} className="mt-1 flex items-start gap-1 text-[11px] text-ink-brand">
            <TriangleAlert className="mt-px h-3 w-3 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">
              {host} isn&apos;t connected yet.{" "}
              <Link href="/settings/sites" className="underline">
                Finish setup
              </Link>
            </span>
          </p>
        ))}
      </div>
      <ul>
        {site.sections.map((section) => (
          <SectionRow key={section.id} site={site} section={section} depth={0} />
        ))}
      </ul>
      <button
        type="button"
        onClick={() => setCreating(true)}
        className="mx-1 flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-ink-muted hover:bg-wash-1"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden /> New section
      </button>
    </section>
  );
}
