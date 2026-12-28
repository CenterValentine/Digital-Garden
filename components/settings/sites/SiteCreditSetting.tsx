"use client";

/** One site's switch for the "Grown in thinketh" credit. On until the owner turns it off. */

import { Switch } from "@/components/client/ui/switch";
import { SavedIndicator, SettingRow, useSaveTracker } from "@/components/settings/ui";
import { siteShowsCredit } from "@/lib/domain/platform/site-brand";
import { useSettingsStore } from "@/state/settings-store";

export function SiteCreditSetting({ tenantId }: { tenantId: string }) {
  const stored = useSettingsStore((state) => state.siteAppearance?.sites?.[tenantId]);
  const setSiteAppearanceSettings = useSettingsStore((state) => state.setSiteAppearanceSettings);
  const { status, error, track } = useSaveTracker();

  return (
    <div className="px-4 py-1">
      <SettingRow
        label="Show Thinketh credit on published content"
        description="A small credit at the foot of published content. Custom domains never show it."
        htmlFor={`${tenantId}-credit`}
      >
        <SavedIndicator status={status} error={error} />
        <Switch
          id={`${tenantId}-credit`}
          checked={siteShowsCredit(stored)}
          onCheckedChange={(next) =>
            void track(setSiteAppearanceSettings({ sites: { [tenantId]: { credit: next } } }))
          }
        />
      </SettingRow>
    </div>
  );
}
