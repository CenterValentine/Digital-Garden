"use client";

/**
 * Settings → Reader → Your library: the institution's link resolver (OpenURL)
 * and proxy (EZproxy), for the "through your library" rung of the access
 * ladder (lib/domain/research/institution.ts). Saved per user on blur.
 */

import { useState } from "react";
import { toast } from "sonner";
import { useSettingsStore } from "@/state/settings-store";

const input = "h-8 w-full rounded border border-black/10 bg-transparent px-2 text-xs placeholder:text-muted-foreground dark:border-white/10";

export function InstitutionSettings() {
  const institution = useSettingsStore((state) => state.research?.institution) ?? {};
  const setResearchSettings = useSettingsStore((state) => state.setResearchSettings);
  const [draft, setDraft] = useState({ name: institution.name ?? "", openUrl: institution.openUrl ?? "", ezproxy: institution.ezproxy ?? "" });

  const save = async (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    for (const key of ["openUrl", "ezproxy"] as const) {
      if (next[key] && !/^https:\/\//i.test(next[key])) {
        toast.error("Library links must start with https://");
        return;
      }
    }
    await setResearchSettings({ institution: { name: next.name.trim() || undefined, openUrl: next.openUrl.trim(), ezproxy: next.ezproxy.trim() } });
  };

  const field = (key: keyof typeof draft, label: string, placeholder: string, help: string) => (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{label}</span>
      <input
        value={draft[key]}
        placeholder={placeholder}
        onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
        onBlur={() => void save({})}
        className={input}
      />
      <span className="block text-[11px] text-muted-foreground">{help}</span>
    </label>
  );

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {field("name", "Library name", "e.g. State University Libraries", "Shown on the links (“Find it at …”).")}
      {field("openUrl", "Link resolver (OpenURL)", "https://resolver.example.edu/openurl", "Your library's “Find It / Get It” base address — ask the library, or copy it from a Find It link.")}
      {field("ezproxy", "Proxy (EZproxy) prefix", "https://ezproxy.example.edu/login?url=", "Papers you can't read here open through it, signed in as you.")}
    </div>
  );
}
