"use client";

/** One site in Settings: the same band as in the Publishing panel, with what can be changed under it. */

import { useState } from "react";
import { ChevronRight, Copy, ExternalLink, Pencil, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/core/utils";
import {
  dangerBtn,
  errorCls,
  fieldCls,
  helpCls,
  primaryBtn,
  secondaryBtn,
} from "@/extensions/publishing/components/form-styles";
import {
  copyAddress,
  openAddress,
  useRowMenu,
  type RowMenuItem,
} from "@/extensions/publishing/components/view-mode/RowMenu";
import { rendersSitePages } from "@/lib/domain/tenancy/site-address";
import { absoluteAddress, displayAddress } from "@/extensions/publishing/lib/client-api";
import { HostManagement } from "./HostManagement";
import { SiteCrawlerSettings } from "./SiteCrawlerSettings";
import { SiteCreditSetting, SiteThemeSwitchSetting } from "./SiteLookSettings";
import { SiteThemes } from "./SiteThemes";
import { SiteHomeSetting, SitePartsSetting, SiteTaglineSetting } from "./SiteThemeSettings";
import type { SiteRow } from "./types";

interface SiteCardProps {
  /** Arrived from the Publishing panel's "Design". */
  designHere?: boolean;
  site: SiteRow;
  isMain: boolean;
  platformDomain: string | null;
  onChanged: () => Promise<void>;
}

type Open = "domain" | "crawlers" | null;

export function SiteCard({ site, isMain, platformDomain, onChanged, designHere }: SiteCardProps) {
  const [open, setOpen] = useState<Open>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const url = absoluteAddress(site.publicUrl ?? "");

  async function send(method: "PATCH" | "DELETE", body: object | undefined, done: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/user/tenants/${site.id}`, {
        method,
        ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      if (!res.ok) {
        const answer = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(answer?.error ?? "That couldn't be saved. Try again.");
      }
      setRenaming(null);
      setConfirmingDelete(false);
      toast.success(done);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That couldn't be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const items: RowMenuItem[] = [
    { label: "Rename", icon: Pencil, onSelect: () => setRenaming(site.displayName) },
    { label: "Copy address", icon: Copy, onSelect: () => copyAddress(url) },
    { label: "Open in browser", icon: ExternalLink, onSelect: () => openAddress(url) },
  ];
  if (!isMain) {
    items.push(
      {
        label: "Make this the main site",
        icon: Star,
        onSelect: () => void send("PATCH", { asPrimary: true }, `${site.displayName} is now your main site.`),
      },
      { label: "Delete", icon: Trash2, onSelect: () => setConfirmingDelete(true) },
    );
  }
  const { rowProps, menu } = useRowMenu(site.displayName, items);

  const section = (key: Exclude<Open, null>, label: string, children: React.ReactNode) => (
    <div>
      <button
        type="button"
        aria-expanded={open === key}
        onClick={() => setOpen(open === key ? null : key)}
        className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-sm text-ink hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open === key && "rotate-90")} aria-hidden />
        {label}
      </button>
      {open === key && <div className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );

  return (
    <section
      aria-label={site.displayName}
      className="overflow-hidden rounded-lg border border-(--edge) surface-raised"
    >
      <div className="group border-b border-(--edge) surface-chrome px-4 py-2.5" {...rowProps}>
        <div className="flex items-center gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 truncate font-semibold text-ink hover:underline"
          >
            {displayAddress(url).replace(/\/$/, "")}
          </a>
          {isMain && (
            <span className="shrink-0 rounded-full border border-current px-1.5 text-[11px] text-ink-brand">Main site</span>
          )}
          <span className="ml-auto">{menu}</span>
        </div>
        {renaming === null ? (
          <p className="truncate text-xs text-ink-muted">{site.displayName}</p>
        ) : (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (renaming.trim()) void send("PATCH", { displayName: renaming.trim() }, "Renamed.");
            }}
          >
            <input
              ref={(el) => {
                if (el && !el.dataset.ready) {
                  el.dataset.ready = "true";
                  // After the menu has given the focus back.
                  setTimeout(() => el.select(), 0);
                }
              }}
              aria-label="Name"
              className={fieldCls}
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
            />
            <button type="submit" className={primaryBtn} disabled={busy || !renaming.trim()}>Save</button>
            <button type="button" className={secondaryBtn} onClick={() => setRenaming(null)}>Cancel</button>
          </form>
        )}
        {error && <p role="alert" className={errorCls}>{error}</p>}
      </div>

      {confirmingDelete && (
        <div className="space-y-2 border-b border-(--edge) px-4 py-3 text-ink">
          <p className="text-sm">Delete {site.displayName}? This can&apos;t be undone.</p>
          <div className="flex gap-2">
            <button type="button" className={secondaryBtn} onClick={() => setConfirmingDelete(false)}>Cancel</button>
            <button
              type="button"
              className={dangerBtn}
              disabled={busy}
              onClick={() => void send("DELETE", undefined, `${site.displayName} was deleted.`)}
            >
              Delete site
            </button>
          </div>
        </div>
      )}

      <div className="divide-y divide-(--edge)/35">
        {section("domain", "Your own domain", <HostManagement tenantId={site.id} />)}
        {section("crawlers", "Search & AI", <SiteCrawlerSettings tenantId={site.id} />)}
        <SiteThemes
          tenantId={site.id}
          kinds={rendersSitePages(site) ? ["section", "article"] : undefined}
          openOnArrival={designHere}
        />
        {/* The personal site's front page is hand-built. */}
        {!rendersSitePages(site) && <SiteTaglineSetting tenantId={site.id} />}
        <SitePartsSetting tenantId={site.id} kinds={rendersSitePages(site) ? ["section", "article"] : undefined} />
        {!rendersSitePages(site) && <SiteHomeSetting tenantId={site.id} />}
        {/* The personal site's own header already has a Day/Night button. */}
        {!rendersSitePages(site) && <SiteThemeSwitchSetting tenantId={site.id} />}
        {platformDomain && <SiteCreditSetting tenantId={site.id} />}
      </div>
      {platformDomain && (
        <p className={cn(helpCls, "border-t border-(--edge)/35 px-4 py-2")}>
          Also at <span className="font-mono">{platformDomain}/u/{site.slug}</span>
        </p>
      )}
    </section>
  );
}
