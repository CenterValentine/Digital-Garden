"use client";

/**
 * One instance-wide switch (lib/domain/platform-settings). Optimistic until
 * the server agrees: a refused change flips back and says why.
 */

import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/client/ui/switch";

interface PlatformSettingSwitchProps {
  settingKey: string;
  label: string;
  description: string;
  initialValue: boolean;
}

export function PlatformSettingSwitch({ settingKey, label, description, initialValue }: PlatformSettingSwitchProps) {
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);

  async function change(next: boolean) {
    setValue(next);
    setSaving(true);
    try {
      const res = await fetch("/api/admin/platform-settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: settingKey, value: next }),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (!res.ok || !body?.success) {
        setValue(!next);
        toast.error(body?.error?.message ?? "The setting couldn't be saved.");
        return;
      }
      toast.success(`${label}: ${next ? "on" : "off"}`);
    } catch {
      setValue(!next);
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
      <Switch id={id} checked={value} disabled={saving} onCheckedChange={change} />
    </div>
  );
}
