"use client";

/** Settings → Garden Canvas. Instant-apply, like Appearance. */

import { Sprout } from "lucide-react";
import { RadioCardGroup, SavedIndicator, SettingSection, SettingsPage, useSaveTracker } from "@/components/settings/ui";
import { useSettingsStore } from "@/state/settings-store";
import { DEFAULT_GARDEN_OPENING_ID, GARDEN_OPENING_CHOICES, type GardenOpeningId } from "../openings/choices";

const OPTIONS = GARDEN_OPENING_CHOICES.map((c) => ({ value: c.id as GardenOpeningId, title: c.title, description: c.description }));

export function GardenCanvasSettings() {
  const setGardenCanvasSettings = useSettingsStore((s) => s.setGardenCanvasSettings);
  const opening = useSettingsStore((s) => s.gardenCanvas?.opening ?? DEFAULT_GARDEN_OPENING_ID);
  const { status, error, track } = useSaveTracker();

  return (
    <SettingsPage
      title="Garden Canvas"
      description="The garden that opens from the empty part of the top bar."
      icon={<Sprout className="h-4 w-4" />}
    >
      <SettingSection
        title="Opening"
        description="How the garden arrives, and how it leaves. To see your choice, go back to your notes and click the empty part of the top bar. If your device is set to reduce motion, the garden simply appears."
        action={<SavedIndicator status={status} error={error} />}
      >
        <RadioCardGroup
          aria-label="Opening"
          columns={2}
          value={opening}
          options={OPTIONS}
          onValueChange={(next) => {
            if (next !== opening) void track(setGardenCanvasSettings({ opening: next }));
          }}
        />
      </SettingSection>
    </SettingsPage>
  );
}
