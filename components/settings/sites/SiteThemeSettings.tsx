"use client";

/** A site's theme, and where "home" goes on it. */

import { useEffect, useState } from "react";
import { SavedIndicator, useSaveTracker } from "@/components/settings/ui";
import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import { siteTheme, type SiteHome } from "@/lib/domain/platform/site-brand";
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
      <div className="grid gap-2 sm:grid-cols-2">
        {THEME_IDS.map((id) => {
          const theme = STARTING_THEMES[id];
          return (
            <label
              key={id}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg border p-2.5 focus-within:ring-2 focus-within:ring-primary",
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
              <span aria-hidden className="flex h-9 w-12 flex-none overflow-hidden rounded-md border border-(--edge)/50">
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

interface PathNode {
  id: string;
  title: string;
  tenantId: string | null;
  children: PathNode[];
}

interface ItemRow {
  id: string;
  publicTitle: string | null;
  slug: string;
  state: string;
  tenant: { id: string } | null;
}

function useHomeTargets(tenantId: string) {
  const [targets, setTargets] = useState<{ sections: Target[]; items: Target[] }>({ sections: [], items: [] });
  useEffect(() => {
    let live = true;
    const read = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url} ${res.status}`);
      return res.json();
    };
    Promise.all([read("/api/publishing/paths"), read("/api/publishing/items")])
      .then(([tree, rows]) => {
        const sections: Target[] = [];
        const walk = (nodes: PathNode[], trail: string) => {
          for (const node of nodes) {
            const label = trail ? `${trail} / ${node.title}` : node.title;
            if (node.tenantId === tenantId) sections.push({ value: `section:${node.id}`, label });
            walk(node.children, label);
          }
        };
        walk(tree as PathNode[], "");
        const list = (Array.isArray(rows) ? rows : (rows.items ?? [])) as ItemRow[];
        const items = list
          .filter((row) => row.tenant?.id === tenantId && row.state === "published")
          .map((row) => ({ value: `item:${row.id}`, label: row.publicTitle ?? row.slug }));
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
