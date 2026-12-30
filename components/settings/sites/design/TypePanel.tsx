"use client";

import { fieldCls, helpCls, labelCls } from "@/extensions/publishing/components/form-styles";
import {
  FONT_IDS,
  THEME_FONTS,
  THEME_SIZES,
  type FontId,
  type SizeId,
  type ThemeContent,
} from "@/lib/domain/publishing/themes/contract";
import { smallBtn } from "./controls";

export function TypePanel({ content, onChange }: { content: ThemeContent; onChange: (next: ThemeContent) => void }) {
  const font = (key: "body" | "heading", label: string) => (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <select
        className={fieldCls}
        value={content.fonts[key] ?? ""}
        onChange={(event) => {
          const fonts = { ...content.fonts, [key]: (event.target.value || undefined) as FontId | undefined };
          if (!event.target.value) delete fonts[key];
          onChange({ ...content, fonts });
        }}
      >
        <option value="">The theme&apos;s own</option>
        {FONT_IDS.map((id) => (
          <option key={id} value={id}>
            {THEME_FONTS[id].label}
            {key === "body" && !THEME_FONTS[id].reading ? " (harder to read)" : ""}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      {font("heading", "Titles and headings")}
      {font("body", "Text")}
      {(Object.keys(THEME_SIZES) as SizeId[]).map((id) => {
        const rule = THEME_SIZES[id];
        const value = content.sizes[id];
        const [low, high] = rule.guide;
        const set = (next: number | undefined) => {
          const sizes = { ...content.sizes, [id]: next };
          if (next === undefined) delete sizes[id];
          onChange({ ...content, sizes });
        };
        return (
          <div key={id}>
            <div className="flex items-baseline justify-between">
              <label htmlFor={`size-${id}`} className={labelCls}>{rule.label}</label>
              <span className="text-xs text-ink-muted">
                {value === undefined ? "Theme's own" : `${value}${rule.unit}`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                id={`size-${id}`}
                type="range"
                min={rule.hard[0]}
                max={rule.hard[1]}
                step={rule.step}
                value={value ?? (low + high) / 2}
                className="min-w-0 flex-1 accent-(--color-primary)"
                onChange={(event) => set(Number(event.target.value))}
              />
              <button type="button" className={smallBtn} disabled={value === undefined} onClick={() => set(undefined)}>
                Reset
              </button>
            </div>
            <p className={helpCls}>
              Reads well from {low} to {high}
              {rule.unit}.
            </p>
          </div>
        );
      })}
    </div>
  );
}
