/**
 * Links & Desktop Settings (MCP-APPS-PLAN §1.6)
 *
 * How a garden link opens when you click it somewhere else (ChatGPT, Claude,
 * email), and where in the workspace it lands. Instant-apply, like Appearance.
 * Values and rules: lib/domain/content/open-link-preferences.ts.
 */

"use client";

import { AppWindow, ArrowRightLeft, Columns2, Globe, HelpCircle, Layers, PanelTop } from "lucide-react";

import {
  RadioCardGroup,
  SavedIndicator,
  SettingRow,
  SettingSection,
  SettingsPage,
  useSaveTracker,
  type RadioCardOption,
} from "@/components/settings/ui";
import {
  DEFAULT_OPEN_IN,
  DEFAULT_PLACEMENT,
  type OpenInPreference,
  type OpenPlacement,
} from "@/lib/domain/content/open-link-preferences";
import { useSettingsStore } from "@/state/settings-store";

const OPEN_IN_OPTIONS: RadioCardOption<OpenInPreference>[] = [
  {
    value: "desktop",
    title: "Desktop app",
    description: "Tries the Digital Garden app first, and opens in this browser if the app isn't there.",
    icon: <AppWindow className="h-4 w-4" />,
  },
  {
    value: "browser",
    title: "Browser",
    description: "Always opens in the browser. The app is never tried.",
    icon: <Globe className="h-4 w-4" />,
  },
  {
    value: "ask",
    title: "Ask each time",
    description: "Shows a choice every time, so you pick the app or the browser.",
    icon: <HelpCircle className="h-4 w-4" />,
  },
];

const PLACEMENT_OPTIONS: RadioCardOption<OpenPlacement>[] = [
  {
    value: "tab",
    title: "New tab",
    description: "A new tab in the pane you are working in. What you are reading stays open.",
    icon: <PanelTop className="h-4 w-4" />,
  },
  {
    value: "current",
    title: "Current pane",
    description: "Replaces the preview tab in the pane you are working in, like a single click in the file tree.",
    icon: <Layers className="h-4 w-4" />,
  },
  {
    value: "opposite",
    title: "Opposite pane",
    description: "The other pane of a split. With one pane open there is no other, so it opens as a new tab.",
    icon: <Columns2 className="h-4 w-4" />,
  },
];

export default function LinksSettingsPage() {
  const setLinksSettings = useSettingsStore((state) => state.setLinksSettings);
  const openIn = useSettingsStore((state) => state.links?.openIn ?? DEFAULT_OPEN_IN);
  const placement = useSettingsStore((state) => state.links?.placement ?? DEFAULT_PLACEMENT);
  const { status, error, track } = useSaveTracker();

  return (
    <SettingsPage
      title="Links & Desktop"
      description="What happens when you click a link to your garden from ChatGPT, Claude, email or anywhere else."
      icon={<ArrowRightLeft className="h-4 w-4" />}
    >
      <SettingSection
        title="Opening garden links"
        description="Applies to garden links you click outside the garden."
        action={<SavedIndicator status={status} error={error} />}
      >
        <SettingRow
          label="Open garden links in"
          info="Where a garden link opens when you click it in ChatGPT, Claude, email or anywhere else. “Ask each time” shows a choice every time, so you pick the app or the browser."
          layout="stack"
        >
          <RadioCardGroup
            aria-label="Open garden links in"
            value={openIn}
            onValueChange={(next) => {
              if (next !== openIn) void track(setLinksSettings({ openIn: next }));
            }}
            options={OPEN_IN_OPTIONS}
          />
        </SettingRow>

        <SettingRow
          label="Where in the app"
          info="Which pane a note opens in when it comes from outside the garden. Your current pane, a new tab, or the other pane of a split. This applies when the desktop app is already open."
          layout="stack"
        >
          <RadioCardGroup
            aria-label="Where in the app"
            value={placement}
            onValueChange={(next) => {
              if (next !== placement) void track(setLinksSettings({ placement: next }));
            }}
            options={PLACEMENT_OPTIONS}
          />
        </SettingRow>
      </SettingSection>
    </SettingsPage>
  );
}
