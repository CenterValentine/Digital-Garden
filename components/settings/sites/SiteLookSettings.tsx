"use client";

/** One site's switches for how its published pages look. */

import { Switch } from "@/components/client/ui/switch";
import { SavedIndicator, SettingRow, useSaveTracker } from "@/components/settings/ui";
import { siteOffersThemeSwitch, siteShowsCredit, type SiteLook } from "@/lib/domain/platform/site-brand";
import { useSettingsStore } from "@/state/settings-store";

/** Off until the owner turns it on: pages follow the visitor's device. */
export function SiteThemeSwitchSetting({ tenantId }: { tenantId: string }) {
  return (
    <SiteLookSwitch
      tenantId={tenantId}
      field="themeSwitch"
      read={siteOffersThemeSwitch}
      label="Show a light/dark button on published pages"
      description="Pages match each visitor's device. Turn this on to let them choose."
    />
  );
}

/** The "Grown in thinketh" credit. On until the owner turns it off. */
export function SiteCreditSetting({ tenantId }: { tenantId: string }) {
  return (
    <SiteLookSwitch
      tenantId={tenantId}
      field="credit"
      read={siteShowsCredit}
      label="Show Thinketh credit on published content"
      description="A small credit at the foot of published content. Custom domains never show it."
    />
  );
}

function SiteLookSwitch({
  tenantId,
  field,
  read,
  label,
  description,
}: {
  tenantId: string;
  field: keyof SiteLook;
  read: (look: SiteLook | undefined) => boolean;
  label: string;
  description: string;
}) {
  const stored = useSettingsStore((state) => state.siteAppearance?.sites?.[tenantId]);
  const setSiteAppearanceSettings = useSettingsStore((state) => state.setSiteAppearanceSettings);
  const { status, error, track } = useSaveTracker();
  const id = `${tenantId}-${field}`;

  return (
    <div className="px-4 py-1">
      <SettingRow label={label} description={description} htmlFor={id}>
        <div className="flex items-center gap-3">
          {/* A held slot, so "Saved" neither touches the switch nor reflows the text. */}
          <span className="flex min-w-16 justify-end">
            <SavedIndicator status={status} error={error} />
          </span>
          <Switch
            id={id}
            checked={read(stored)}
            onCheckedChange={(next) =>
              void track(setSiteAppearanceSettings({ sites: { [tenantId]: { [field]: next } } }))
            }
          />
        </div>
      </SettingRow>
    </div>
  );
}
