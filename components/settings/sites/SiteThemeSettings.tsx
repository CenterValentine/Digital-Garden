"use client";

/** A site's theme, the parts its pages have, its tagline, and where "home" goes. */

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { SavedIndicator, useSaveTracker } from "@/components/settings/ui";
import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import type { SiteMapSection, SiteMapSite } from "@/extensions/publishing/lib/site-map";
import { siteTagline, siteTheme, type SiteHome } from "@/lib/domain/platform/site-brand";
import {
  arrangeParts,
  isLockedPart,
  PAGE_KINDS,
  PART_LABELS,
  type PageKind,
  type PartSetting,
} from "@/lib/domain/publishing/themes/parts";
import { STARTING_THEMES } from "@/lib/domain/publishing/themes/starting";
import { THEME_IDS } from "@/lib/domain/publishing/themes/types";
import { cn } from "@/lib/core/utils";
import { useSettingsStore } from "@/state/settings-store";

function useSiteLook(tenantId: string) {
  const look = useSettingsStore((state) => state.siteAppearance?.sites?.[tenantId]);
  const save = useSettingsStore((state) => state.setSiteAppearanceSettings);
  return { look, save };
}

export function SiteThemePicker({ tenantId }: { tenantId: string }) {
  const { look, save } = useSiteLook(tenantId);
  const { status, error, track } = useSaveTracker();
  const chosen = siteTheme(look).id;

  return (
    <fieldset className="px-4 py-3">
      <legend className="sr-only">Theme</legend>
      <div className="mb-2 flex items-center justify-between">
        <span aria-hidden className={labelCls}>Theme</span>
        <SavedIndicator status={status} error={error} />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {THEME_IDS.map((id) => {
          const theme = STARTING_THEMES[id];
          return (
            <label
              key={id}
              className={cn(
                // `relative` keeps the hidden radio inside its tile: without it, focusing
                // one scrolls the page's outer frame and the settings vanish.
                "relative flex cursor-pointer flex-col items-start gap-2 rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-primary",
                chosen === id ? "border-primary" : "border-(--edge)/50 hover:border-(--edge)",
              )}
            >
              <input
                type="radio"
                name={`theme-${tenantId}`}
                className="sr-only"
                checked={chosen === id}
                onChange={() => void track(save({ sites: { [tenantId]: { theme: id } } }))}
              />
              {/* The theme's own light and dark, so the choice can be seen. */}
              <span aria-hidden className="flex h-9 w-full flex-none overflow-hidden rounded-md border border-(--edge)/50">
                {[theme.light, theme.dark].map((colors, i) => (
                  <span key={i} className="flex flex-1 flex-col justify-center gap-1 px-1" style={{ background: colors.bg }}>
                    <span className="h-1 rounded-full" style={{ background: colors.title }} />
                    <span className="h-1 w-3/4 rounded-full" style={{ background: colors.link }} />
                  </span>
                ))}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">{theme.name}</span>
                <span className={cn(helpCls, "block")}>{theme.description}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

interface Target {
  value: string;
  label: string;
}

function useHomeTargets(tenantId: string) {
  const [targets, setTargets] = useState<{ sections: Target[]; items: Target[] }>({ sections: [], items: [] });
  useEffect(() => {
    let live = true;
    fetch("/api/publishing/site-map")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then(({ sites }: { sites: SiteMapSite[] }) => {
        const sections: Target[] = [];
        const items: Target[] = [];
        const walk = (nodes: SiteMapSection[], trail: string) => {
          for (const node of nodes) {
            const label = trail ? `${trail} / ${node.title}` : node.title;
            sections.push({ value: `section:${node.id}`, label });
            for (const article of node.articles) {
              if (article.state === "published") items.push({ value: `item:${article.id}`, label: article.title });
            }
            walk(node.sections, label);
          }
        };
        walk(sites.find((site) => site.id === tenantId)?.sections ?? [], "");
        if (live) setTargets({ sections, items });
      })
      // The front page and another address still work without the lists.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tenantId]);
  return targets;
}

export function SiteHomeSetting({ tenantId }: { tenantId: string }) {
  const { look, save } = useSiteLook(tenantId);
  const { status, error, track } = useSaveTracker();
  const { sections, items } = useHomeTargets(tenantId);
  const home: SiteHome = look?.home ?? { kind: "front" };
  const [kind, setKind] = useState<SiteHome["kind"] | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  const shownKind = kind ?? home.kind;
  const value = shownKind === "section" || shownKind === "item" ? `${shownKind}:${home.id}` : shownKind;
  const id = `${tenantId}-home`;
  const put = (next: SiteHome) => void track(save({ sites: { [tenantId]: { home: next } } }));
  const address = url ?? home.url ?? "";
  const valid = /^https?:\/\/\S+\.\S+/i.test(address);

  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className={labelCls}>Home goes to</label>
        <SavedIndicator status={status} error={error} />
      </div>
      <select
        id={id}
        value={value}
        className={fieldCls}
        onChange={(event) => {
          const [next, target] = event.target.value.split(":") as [SiteHome["kind"], string?];
          setKind(next);
          // Another address is saved once it has one.
          if (next !== "url") put({ kind: next, id: target });
        }}
      >
        <option value="front">This site&apos;s front page</option>
        {sections.length > 0 ? (
          <optgroup label="A section">
            {sections.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </optgroup>
        ) : null}
        {items.length > 0 ? (
          <optgroup label="An article">
            {items.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </optgroup>
        ) : null}
        <option value="url">Another address…</option>
      </select>
      {shownKind === "url" ? (
        <input
          type="url"
          aria-label="Home address"
          placeholder="https://example.com"
          value={address}
          className={fieldCls}
          onChange={(event) => setUrl(event.target.value)}
          onBlur={() => {
            if (valid) put({ kind: "url", url: address.trim() });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      ) : null}
      <p className={helpCls}>
        {shownKind === "url" && address && !valid
          ? "Start with https://."
          : "Where your logo, your site's name and Home in the trail take a visitor."}
      </p>
    </div>
  );
}

export function SiteTaglineSetting({ tenantId }: { tenantId: string }) {
  const { look, save } = useSiteLook(tenantId);
  const { status, error, track } = useSaveTracker();
  const [typed, setTyped] = useState<string | null>(null);
  const saved = siteTagline(look);
  const id = `${tenantId}-tagline`;

  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className={labelCls}>Tagline</label>
        <SavedIndicator status={status} error={error} />
      </div>
      <input
        id={id}
        value={typed ?? saved}
        maxLength={160}
        className={fieldCls}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={() => {
          const next = typed?.trim();
          if (next !== undefined && next !== saved) void track(save({ sites: { [tenantId]: { tagline: next } } }));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <p className={helpCls}>The line under your site&apos;s name on its front page. Leave it empty for none.</p>
    </div>
  );
}

const PAGE_NAMES: Record<PageKind, string> = { front: "Front page", section: "Section pages", article: "Articles" };

const moveButton =
  "rounded p-1 text-ink-muted hover:bg-wash-1 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:hover:bg-transparent";

export function SitePartsSetting({ tenantId, kinds = PAGE_KINDS }: { tenantId: string; kinds?: readonly PageKind[] }) {
  const { look, save } = useSiteLook(tenantId);
  const { status, error, track } = useSaveTracker();

  const put = (kind: PageKind, next: PartSetting[]) =>
    void track(save({ sites: { [tenantId]: { parts: { ...look?.parts, [kind]: next } } } }));

  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <span className={labelCls}>Page parts</span>
        <SavedIndicator status={status} error={error} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {kinds.map((kind) => {
          const parts = arrangeParts(kind, look?.parts?.[kind]);
          const swap = (i: number, by: number) => {
            const next = [...parts];
            [next[i], next[i + by]] = [next[i + by], next[i]];
            put(kind, next);
          };
          return (
            <fieldset key={kind}>
              <legend className={cn(helpCls, "mb-1")}>{PAGE_NAMES[kind]}</legend>
              <ul className="space-y-0.5">
                {parts.map((part, i) => {
                  const name = PART_LABELS[kind][part.id];
                  const locked = isLockedPart(kind, part.id);
                  return (
                    <li key={part.id} className="flex items-center gap-0.5">
                      <label className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-sm text-ink">
                        <input
                          type="checkbox"
                          checked={part.on}
                          disabled={locked}
                          className="accent-(--color-primary)"
                          onChange={(event) =>
                            put(kind, parts.map((p, j) => (j === i ? { ...p, on: event.target.checked } : p)))
                          }
                        />
                        <span>
                          {name}
                          {locked ? <span className={cn(helpCls, "block")}>Always shown</span> : null}
                        </span>
                      </label>
                      {parts.length > 1 ? (
                        <>
                          <button type="button" className={moveButton} disabled={i === 0} aria-label={`Move ${name} up`} onClick={() => swap(i, -1)}>
                            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                          </button>
                          <button type="button" className={moveButton} disabled={i === parts.length - 1} aria-label={`Move ${name} down`} onClick={() => swap(i, 1)}>
                            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        </>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
