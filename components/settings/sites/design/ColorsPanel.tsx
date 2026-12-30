"use client";

import { RotateCcw } from "lucide-react";
import { fieldCls, helpCls } from "@/extensions/publishing/components/form-styles";
import { COLOR_LABELS, type ColorKey, type ThemeContent } from "@/lib/domain/publishing/themes/contract";
import type { ThemeNote } from "@/lib/domain/publishing/themes/resolve";
import { STARTING_THEMES } from "@/lib/domain/publishing/themes/starting";
import type { ThemeId } from "@/lib/domain/publishing/themes/types";
import { cn } from "@/lib/core/utils";
import { iconBtn, Segmented } from "./controls";

const HEX = /^#[0-9a-f]{6}$/i;

export function ColorsPanel({
  startingTheme,
  content,
  notes,
  mode,
  onMode,
  onChange,
}: {
  startingTheme: ThemeId;
  content: ThemeContent;
  /** Why a color was refused, or reads badly. */
  notes: ThemeNote[];
  mode: "light" | "dark";
  onMode: (mode: "light" | "dark") => void;
  onChange: (next: ThemeContent) => void;
}) {
  const base = STARTING_THEMES[startingTheme][mode];
  const mine = content.colors[mode];
  const set = (key: ColorKey, value: string | undefined) => {
    const next = { ...mine, [key]: value };
    if (value === undefined) delete next[key];
    onChange({ ...content, colors: { ...content.colors, [mode]: next } });
  };

  return (
    <div className="space-y-3">
      <Segmented
        label="Which colors to change"
        value={mode}
        onChange={onMode}
        options={[
          { value: "light", label: "Light colors" },
          { value: "dark", label: "Dark colors" },
        ]}
      />
      <p className={helpCls}>Visitors get light or dark from their device, so set both.</p>
      <ul className="space-y-1.5">
        {(Object.entries(COLOR_LABELS) as [ColorKey, string][]).map(([key, label]) => {
          const value = mine[key] ?? base[key];
          const about = notes.filter(
            (note) => note.part === `${mode} ${key}` || note.part === `${mode} ${label.toLowerCase()}`,
          );
          return (
            <li key={key} className="flex flex-wrap items-center gap-2">
              <input
                type="color"
                aria-label={`${label}, ${mode}`}
                value={HEX.test(value) ? value : "#000000"}
                onChange={(event) => set(key, event.target.value)}
                className="h-8 w-9 flex-none cursor-pointer rounded border border-(--edge) surface-base p-0.5"
              />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{label}</span>
              <input
                aria-label={`${label}, ${mode}, as text`}
                // A new value from the picker or a reset replaces what was typed.
                key={value}
                defaultValue={value}
                maxLength={64}
                className={cn(fieldCls, "w-28 flex-none py-1 font-mono text-xs")}
                onBlur={(event) => {
                  const typed = event.target.value.trim();
                  if (typed && typed !== value && CSS.supports("color", typed)) set(key, typed);
                  else event.target.value = value;
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <button
                type="button"
                className={iconBtn}
                disabled={!mine[key]}
                aria-label={`Reset ${label}`}
                title="Back to the starting theme's color"
                onClick={() => set(key, undefined)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              </button>
              {about.map((note) => (
                <p key={note.message} role="alert" className={`w-full text-xs ${note.level === "removed" ? "text-ink-danger" : "text-ink-muted"}`}>
                  {note.level === "removed" ? "Not used. " : ""}
                  {note.message}
                </p>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
