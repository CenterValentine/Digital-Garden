"use client";

/** Which parts each kind of page has, and in what order. Settings and the Design dialog share it. */

import { helpCls } from "@/extensions/publishing/components/form-styles";
import { cn } from "@/lib/core/utils";
import {
  arrangeParts,
  isLockedPart,
  PAGE_KINDS,
  PART_LABELS,
  type PageKind,
  type PartSetting,
  type SiteParts,
} from "@/lib/domain/publishing/themes/parts";
import { MoveButtons, swapped } from "./controls";

const PAGE_NAMES: Record<PageKind, string> = { front: "Front page", section: "Section pages", article: "Articles" };

export function PartsEditor({
  parts: saved,
  kinds = PAGE_KINDS,
  onChange,
  className,
}: {
  parts: SiteParts | undefined;
  kinds?: readonly PageKind[];
  onChange: (kind: PageKind, next: PartSetting[]) => void;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-4", className)}>
      {kinds.map((kind) => {
        const parts = arrangeParts(kind, saved?.[kind]);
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
                          onChange(kind, parts.map((p, j) => (j === i ? { ...p, on: event.target.checked } : p)))
                        }
                      />
                      <span>
                        {name}
                        {locked ? <span className={cn(helpCls, "block")}>Always shown</span> : null}
                      </span>
                    </label>
                    {parts.length > 1 ? (
                      <MoveButtons name={name} index={i} count={parts.length} onMove={(by) => onChange(kind, swapped(parts, i, by))} />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        );
      })}
    </div>
  );
}
