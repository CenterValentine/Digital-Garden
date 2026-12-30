"use client";

/** The parts a site's pages have, its tagline, and where "home" goes. */

import { useEffect, useState } from "react";
import { SavedIndicator, useSaveTracker } from "@/components/settings/ui";
import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import type { SiteMapSection, SiteMapSite } from "@/extensions/publishing/lib/site-map";
import { siteTagline, type SiteHome } from "@/lib/domain/platform/site-brand";
import type { PageKind } from "@/lib/domain/publishing/themes/parts";
import { useSettingsStore } from "@/state/settings-store";
import { PartsEditor } from "./design/PartsEditor";

function useSiteLook(tenantId: string) {
  const look = useSettingsStore((state) => state.siteAppearance?.sites?.[tenantId]);
  const save = useSettingsStore((state) => state.setSiteAppearanceSettings);
  return { look, save };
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

export function SitePartsSetting({ tenantId, kinds }: { tenantId: string; kinds?: readonly PageKind[] }) {
  const { look, save } = useSiteLook(tenantId);
  const { status, error, track } = useSaveTracker();

  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <span className={labelCls}>Page parts</span>
        <SavedIndicator status={status} error={error} />
      </div>
      <PartsEditor
        className="sm:grid-cols-3"
        kinds={kinds}
        parts={look?.parts}
        onChange={(kind, next) => void track(save({ sites: { [tenantId]: { parts: { ...look?.parts, [kind]: next } } } }))}
      />
    </div>
  );
}
