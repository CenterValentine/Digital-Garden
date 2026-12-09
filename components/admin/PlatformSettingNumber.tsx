"use client";

/**
 * One instance-wide number (lib/domain/platform-settings), saved on blur or
 * Enter. Optimistic until the server agrees: a refused value reverts and the
 * server's reason is shown (the registry schema holds the range).
 */

import { useState } from "react";
import { toast } from "sonner";

interface PlatformSettingNumberProps {
  settingKey: string;
  label: string;
  description: string;
  initialValue: number;
  min: number;
  max: number;
  step: number;
  /** Shown before the field, e.g. "$". */
  prefix?: string;
}

export function PlatformSettingNumber({ settingKey, label, description, initialValue, min, max, step, prefix }: PlatformSettingNumberProps) {
  const [saved, setSaved] = useState(initialValue);
  const [draft, setDraft] = useState(String(initialValue));
  const [saving, setSaving] = useState(false);

  async function save() {
    const next = Number(draft);
    if (!Number.isFinite(next) || next < min || next > max) {
      toast.error(`${label}: enter ${min}–${max}.`);
      setDraft(String(saved));
      return;
    }
    if (next === saved) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/platform-settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: settingKey, value: next }),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (!res.ok || !body?.success) {
        setDraft(String(saved));
        toast.error(body?.error?.message ?? "The setting couldn't be saved.");
        return;
      }
      setSaved(next);
      toast.success(`${label}: ${prefix ?? ""}${next}`);
    } catch {
      setDraft(String(saved));
      toast.error("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const id = `setting-${settingKey}`;
  return (
    <div className="flex items-start justify-between gap-6">
      <div>
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <p className="text-sm text-muted-foreground mt-1">{description}</p>
      </div>
      <div className="flex items-center gap-1 text-sm">
        {prefix ? <span className="text-muted-foreground">{prefix}</span> : null}
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="h-8 w-20 rounded-md border border-border bg-transparent px-2 text-right"
        />
      </div>
    </div>
  );
}
