/**
 * Links & Desktop Settings (MCP-APPS-PLAN §1.6)
 *
 * How a garden link opens when you click it somewhere else (ChatGPT, Claude,
 * email), and where in the workspace it lands. Instant-apply, like Appearance.
 * Values and rules: lib/domain/content/open-link-preferences.ts.
 */

"use client";

import { AppWindow, ArrowRightLeft, Ban, Columns2, Globe, HelpCircle, LayoutGrid, Layers, PanelTop, Sparkles, Zap } from "lucide-react";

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
  DEFAULT_AI_OPEN,
  DEFAULT_ARRANGEMENT,
  DEFAULT_OPEN_IN,
  DEFAULT_PLACEMENT,
  type AiOpenPreference,
  type ArrangementPreference,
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

const AI_OPEN_OPTIONS: RadioCardOption<AiOpenPreference>[] = [
  {
    value: "ask",
    title: "Offer, and I click to open",
    description: "The AI offers, and an Open button appears in your garden. Nothing opens until you click it.",
    icon: <HelpCircle className="h-4 w-4" />,
  },
  {
    value: "always",
    title: "Open it for me",
    description: "When the AI decides showing you a note helps, it opens straight away in the garden window you have open.",
    icon: <Zap className="h-4 w-4" />,
  },
  {
    value: "off",
    title: "Don't open anything",
    description: "The AI gives you a link to click instead, and the in-app chat is not offered the open tool at all.",
    icon: <Ban className="h-4 w-4" />,
  },
];

const ARRANGEMENT_OPTIONS: RadioCardOption<ArrangementPreference>[] = [
  {
    value: "auto",
    title: "A pane each — split",
    description: "Two related items open side by side; three or four each get their own pane. Five or more are spread evenly over four panes as tabs.",
    icon: <Sparkles className="h-4 w-4" />,
  },
  {
    value: "tabs",
    title: "Always tabs",
    description: "Related items open as tabs in one pane, however few. Nothing is ever split.",
    icon: <PanelTop className="h-4 w-4" />,
  },
  {
    value: "split",
    title: "Always split",
    description: "A pane for each item, up to four. Past four, the items are spread evenly over four panes as tabs, so none are buried.",
    icon: <LayoutGrid className="h-4 w-4" />,
  },
];

export default function LinksSettingsPage() {
  const setLinksSettings = useSettingsStore((state) => state.setLinksSettings);
  const openIn = useSettingsStore((state) => state.links?.openIn ?? DEFAULT_OPEN_IN);
  const placement = useSettingsStore((state) => state.links?.placement ?? DEFAULT_PLACEMENT);
  const aiOpen = useSettingsStore((state) => state.links?.aiOpen ?? DEFAULT_AI_OPEN);
  const arrangement = useSettingsStore((state) => state.links?.arrangement ?? DEFAULT_ARRANGEMENT);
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
          info="Where a garden link opens when you click it in ChatGPT, Claude, email or anywhere else. “Desktop app” goes straight to the app, with no browser tab in between. “Ask each time” shows a choice every time, so you pick the app or the browser. An AI you have connected hands you this kind of link first, and can offer the other when it helps (no app on your phone, for example)."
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

      <SettingSection
        title="AI opening notes"
        description="What an AI you have connected (ChatGPT, Claude) may do without you clicking a link."
      >
        <SettingRow
          label="When an AI wants to show you a note"
          info="Applies to an AI you have connected (ChatGPT, Claude) and to the chat in the garden. “Offer” leaves an Open button in your garden and waits for your click; “Open it for me” opens the note straight away, in the workspace the AI chose; “Don't open anything” makes the AI give you a link instead. Either way it opens at most one thing per message. This only reaches a garden window that is open and in use. Otherwise the AI gives you a link."
          layout="stack"
        >
          <RadioCardGroup
            aria-label="When an AI wants to show you a note"
            value={aiOpen}
            onValueChange={(next) => {
              if (next !== aiOpen) void track(setLinksSettings({ aiOpen: next }));
            }}
            options={AI_OPEN_OPTIONS}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title="AI arranging a project"
        description="How an AI you have connected lays out several related items when it gives you one link to them."
      >
        <SettingRow
          label="Arrange related items"
          info="When an AI has two or more items that belong together (to compare them, or for one project), it can hand you ONE link that opens them arranged in your workspace instead of a link for each. “A pane each” puts two items side by side and gives three or four their own pane; five or more are spread evenly over four panes as tabs. “Always tabs” never splits; “Always split” gives each item (up to four) its own pane and spreads any more over four panes. What you say in the chat, such as “put these side by side” or “stack them”, always wins over this. These links open in the browser workspace."
          layout="stack"
        >
          <RadioCardGroup
            aria-label="Arrange related items"
            value={arrangement}
            onValueChange={(next) => {
              if (next !== arrangement) void track(setLinksSettings({ arrangement: next }));
            }}
            options={ARRANGEMENT_OPTIONS}
          />
        </SettingRow>
      </SettingSection>
    </SettingsPage>
  );
}
