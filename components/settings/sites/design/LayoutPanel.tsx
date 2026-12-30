"use client";

import { helpCls } from "@/extensions/publishing/components/form-styles";
import { BAND_ARRANGEMENTS, type BandArrangement, type ThemeContent } from "@/lib/domain/publishing/themes/contract";
import type { PageKind, SiteParts } from "@/lib/domain/publishing/themes/parts";
import { groupTitle } from "./controls";
import { PartsEditor } from "./PartsEditor";

export function LayoutPanel({
  content,
  siteParts,
  kinds,
  onChange,
}: {
  content: ThemeContent;
  siteParts: SiteParts;
  kinds?: readonly PageKind[];
  onChange: (next: ThemeContent) => void;
}) {
  const band = (patch: Partial<ThemeContent["band"]>) => onChange({ ...content, band: { ...content.band, ...patch } });
  const parts = { ...siteParts, ...content.parts };
  const check = (label: string, note: string, checked: boolean, set: (value: boolean) => void) => (
    <label className="flex items-start gap-2 text-sm text-ink">
      <input type="checkbox" className="mt-1 accent-(--color-primary)" checked={checked} onChange={(e) => set(e.target.checked)} />
      <span>
        {label}
        <span className={`${helpCls} block`}>{note}</span>
      </span>
    </label>
  );

  return (
    <div className="space-y-5">
      <fieldset className="space-y-1">
        <legend className={groupTitle}>Top band</legend>
        {content.band.html ? (
          <p className={helpCls}>Your own top band (under Code) is in place of these.</p>
        ) : null}
        {(Object.entries(BAND_ARRANGEMENTS) as [BandArrangement, string][]).map(([id, label]) => (
          <label key={id} className="flex items-center gap-2 py-0.5 text-sm text-ink">
            <input
              type="radio"
              name="band-arrangement"
              className="accent-(--color-primary)"
              checked={content.band.arrangement === id}
              disabled={!!content.band.html}
              onChange={() => band({ arrangement: id })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {check("Keep the top band in view", "It stays at the top while the page scrolls.", content.band.sticky, (sticky) =>
        band({ sticky }),
      )}
      {check("Motion", "Visitors who ask their device for less motion never get it.", content.motion, (motion) =>
        onChange({ ...content, motion }),
      )}
      <div>
        <p className={`${groupTitle} mb-2`}>Page parts</p>
        <PartsEditor
          parts={parts}
          kinds={kinds}
          onChange={(kind, next) => onChange({ ...content, parts: { ...content.parts, [kind]: next } })}
        />
        <p className={helpCls}>These apply to your whole site when you publish.</p>
      </div>
    </div>
  );
}
