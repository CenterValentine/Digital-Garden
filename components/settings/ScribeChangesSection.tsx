"use client";

/**
 * Settings → AI → Scribe changes. The same answer the first-open question
 * saves (`ai.scribe.allowChanges`). Only the app's own screens write it; no AI
 * tool edits settings.
 */

import { SavedIndicator, SettingRow, SettingSection, useSaveTracker } from "@/components/settings/ui";
import { Switch } from "@/components/client/ui/switch";
import { CHANGES_WITHOUT_ASKING } from "@/components/content/ai/scribe/ScribeConsent";
import { useSettingsStore } from "@/state/settings-store";

export function ScribeChangesSection() {
  const allowed = useSettingsStore((s) => s.ai?.scribe?.allowChanges === true);
  const loaded = useSettingsStore((s) => s.syncedThisSession);
  const setAISettings = useSettingsStore((s) => s.setAISettings);
  const save = useSaveTracker();

  return (
    <SettingSection
      title="Scribe changes"
      description={`When this is on: ${CHANGES_WITHOUT_ASKING} When it is off, Scribe asks before every change.`}
      action={<SavedIndicator status={save.status} error={save.error} />}
    >
      <SettingRow label="Make changes without asking" htmlFor="scribe-allow-changes">
        <Switch
          id="scribe-allow-changes"
          checked={allowed}
          disabled={!loaded}
          onCheckedChange={(on) => void save.track(setAISettings({ scribe: { allowChanges: on } } as never))}
        />
      </SettingRow>
    </SettingSection>
  );
}
