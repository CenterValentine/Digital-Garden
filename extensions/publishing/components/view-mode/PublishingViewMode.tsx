"use client";

/**
 * The site map: each site by its address, its sections, and what is live in
 * them. A section opens a dialog to edit it; an article opens its note.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, FolderPlus, Globe, Loader2, Plus, RefreshCw, Settings, TriangleAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/client/ui/tooltip";
import { absoluteAddress, displayAddress } from "../../lib/client-api";
import type { SiteMapSite } from "../../lib/site-map";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { EditSectionDialog } from "../dialogs/EditSectionDialog";
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";
import { copyAddress, openAddress, useRowMenu } from "./RowMenu";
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
      <EditSectionDialog />
      <div className="flex shrink-0 items-center justify-between border-b border-(--edge) px-3 py-2">
        <p className="text-xs uppercase tracking-[0.18em] text-ink-muted">Publishing</p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded p-1 text-ink-muted hover:bg-wash-1"
            title="Refresh"
            aria-label="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          </button>
          <Link
            href="/settings/sites"
            className="rounded p-1 text-ink-muted hover:bg-wash-1"
            title="Sites & Domains settings"
            aria-label="Sites & Domains settings"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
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
            You don&apos;t have a site yet. Create one to start publishing.
          </p>
        )}
        {sites?.map((site) => <SiteBlock key={site.id} site={site} />)}
        {sites && (
          <div className="border-t border-(--edge) p-3">
            {/* "?new" puts the cursor in the form. A "#" link never leaves the content page. */}
            <Link
              href="/settings/sites?new"
              className="flex items-center justify-center gap-1 rounded-md border border-dashed border-(--edge) px-2 py-1.5 text-xs font-medium text-ink hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden /> New site
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function SiteBlock({ site }: { site: SiteMapSite }) {
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  const url = absoluteAddress(site.publicUrl ?? "");
  const { rowProps, menu } = useRowMenu(site.name, [
    { label: "New section", icon: FolderPlus, onSelect: () => setCreating(true) },
    { label: "Copy address", icon: Copy, onSelect: () => copyAddress(url) },
    { label: "Open in browser", icon: ExternalLink, onSelect: () => openAddress(url) },
    { label: "Site settings", icon: Settings, onSelect: () => router.push("/settings/sites") },
  ]);

  return (
    <section className="pb-5" aria-label={site.name}>
      {creating && <CreatePublicPathDialog site={site} onClose={() => setCreating(false)} />}
      {/* Stays in view while its sections scroll, so you always see whose they are. */}
      <div className="group sticky top-0 z-10 border-b border-(--edge) surface-chrome py-2 pl-3 pr-2" {...rowProps}>
        <div className="flex items-center gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 flex-1 truncate text-sm font-semibold text-ink hover:underline"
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
        {/* On this line, so the address above keeps the full width. */}
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[11px] text-ink-muted">{site.name}</p>
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  aria-label={`New section in ${site.name}`}
                  className="shrink-0 rounded p-1 text-ink-accent hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <Plus className="h-4 w-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="border border-(--edge) surface-chrome text-ink shadow-md">New section</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          {menu}
        </div>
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
      {/* A thin line between top-level sections; the ones inside share a line down the side. */}
      <ul className="divide-y divide-(--edge)/35 *:py-0.5">
        {site.sections.map((section) => (
          <SectionRow key={section.id} site={site} section={section} />
        ))}
      </ul>
      {site.sections.length === 0 && <p className="px-3 pt-2 text-xs text-ink-muted">No sections yet.</p>}
    </section>
  );
}
