"use client";

/** The links across the top. They start as the site's sections. */

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import { LIMITS, type NavLinkSetting, type SiteBrand, type ThemeContent } from "@/lib/domain/publishing/themes/contract";
import type { LinkTargets } from "./client";
import { iconBtn, MoveButtons, smallBtn, swapped } from "./controls";

export function LinksPanel({
  content,
  siteBrand,
  targets,
  onChange,
}: {
  content: ThemeContent;
  siteBrand: SiteBrand;
  targets: LinkTargets;
  onChange: (next: ThemeContent) => void;
}) {
  const [url, setUrl] = useState("");
  const chosen = content.brand?.links ?? siteBrand.links ?? [];
  // A section not mentioned yet joins the end, as on the site.
  const mentioned = new Set(chosen.map((link) => link.id));
  const links: NavLinkSetting[] = [
    ...chosen,
    ...targets.sections.filter((s) => s.top && !mentioned.has(s.id)).map((s) => ({ kind: "section" as const, id: s.id })),
  ];
  const nameOf = (link: NavLinkSetting) =>
    link.kind === "url"
      ? (link.url ?? "")
      : ((link.kind === "section" ? targets.sections : targets.items).find((t) => t.id === link.id)?.label ?? "Removed");
  const save = (next: NavLinkSetting[]) =>
    onChange({ ...content, brand: { ...content.brand, links: next.slice(0, LIMITS.links) } });
  const set = (i: number, patch: Partial<NavLinkSetting>) => save(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const full = links.length >= LIMITS.links;
  const validUrl = /^https?:\/\/\S+\.\S+/i.test(url.trim());

  return (
    <div className="space-y-4">
      <ul className="space-y-1.5">
        {links.map((link, i) => {
          const name = nameOf(link);
          return (
            <li key={`${link.kind}-${link.id ?? link.url}`} className="flex items-center gap-1">
              <input type="checkbox" className="accent-(--color-primary)" aria-label={`Show ${name}`} checked={!link.hidden} onChange={(e) => set(i, { hidden: !e.target.checked })} />
              <input
                aria-label={`Label for ${name}`}
                key={link.label ?? ""}
                defaultValue={link.label ?? ""}
                placeholder={name}
                maxLength={60}
                className={`${fieldCls} min-w-0 flex-1 py-1`}
                onBlur={(e) => {
                  const label = e.target.value.trim();
                  if (label !== (link.label ?? "")) set(i, { label: label || undefined });
                }}
              />
              <MoveButtons name={name} index={i} count={links.length} onMove={(by) => save(swapped(links, i, by))} />
              {link.kind === "section" ? null : (
                <button type="button" className={iconBtn} aria-label={`Remove ${name}`} onClick={() => save(links.filter((_, j) => j !== i))}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <label className="block">
        <span className={labelCls}>Add a link to an article or a section</span>
        <select
          className={fieldCls}
          value=""
          disabled={full}
          onChange={(event) => {
            const [kind, id] = event.target.value.split(":") as ["section" | "item", string];
            if (id) save([...links, { kind, id }]);
          }}
        >
          <option value="">Choose…</option>
          <optgroup label="Sections">
            {targets.sections.filter((s) => !links.some((l) => l.id === s.id)).map((s) => <option key={s.id} value={`section:${s.id}`}>{s.label}</option>)}
          </optgroup>
          <optgroup label="Articles">
            {targets.items.filter((s) => !links.some((l) => l.id === s.id)).map((s) => <option key={s.id} value={`item:${s.id}`}>{s.label}</option>)}
          </optgroup>
        </select>
      </label>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!validUrl) return;
          save([...links, { kind: "url", url: url.trim() }]);
          setUrl("");
        }}
      >
        <input type="url" aria-label="Link to another address" placeholder="https://example.com" className={fieldCls} value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" className={smallBtn} disabled={!validUrl || full}>Add</button>
      </form>
      <p className={helpCls}>Untick a section to leave it out. Type over a name to change what the link says.</p>
    </div>
  );
}
