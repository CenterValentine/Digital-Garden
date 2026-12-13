/**
 * Search & AI settings for one site (MCP-APPS-PLAN §8, D21): three requests a
 * site owner makes of crawlers, each with an (i) in plain words. Instant-apply;
 * the choice is read by robots.txt (lib/domain/publishing/agent-readable.ts).
 * Every toggle's defaults live in DEFAULT_CRAWLER_SIGNALS: search on, AI answers
 * on, AI training off.
 */

"use client";

import { Check, X } from "lucide-react";

import { Switch } from "@/components/client/ui/switch";
import { SavedIndicator, SettingRow, useSaveTracker } from "@/components/settings/ui";
import {
  NAMED_CRAWLERS,
  normalizeSignals,
  type CrawlerSignals,
} from "@/lib/domain/publishing/agent-readable";
import { useSettingsStore } from "@/state/settings-store";

const TOGGLES: Array<{ key: keyof CrawlerSignals; label: string; description: string; info: string }> = [
  {
    key: "search",
    label: "Search engines",
    description: "Let Google, Bing and other search engines list this site.",
    info: "Lets Google, Bing and other search engines list this site so people can find it. Turn off to keep the site reachable only by people who have the link.",
  },
  {
    key: "aiInput",
    label: "AI answers",
    description: "Let AI assistants read a page while answering someone's question.",
    info: "Lets AI assistants (ChatGPT search, Claude, Perplexity, Google's AI answers) read a page while answering someone's question. They usually quote it and link back, so this is how many people now find sites. Turn off and AI assistants won't use your pages in their answers.",
  },
  {
    key: "aiTrain",
    label: "AI training",
    description: "Let AI companies train future models on your pages.",
    info: "Lets AI companies copy your pages into the data they train future models on. Once text is in a trained model it can't be taken back out, and training gives no link or visit in return. Turn on only if you want your writing to help train AI models.",
  },
];

export function SiteCrawlerSettings({ tenantId }: { tenantId: string }) {
  const stored = useSettingsStore((state) => state.agentAccess?.sites?.[tenantId]);
  const setAgentAccessSettings = useSettingsStore((state) => state.setAgentAccessSettings);
  const { status, error, track } = useSaveTracker();
  const signals = normalizeSignals(stored);

  return (
    <div className="space-y-4 rounded-lg border border-black/10 p-4 dark:border-white/10">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          What this site asks of search engines and AI crawlers.
        </p>
        <SavedIndicator status={status} error={error} />
      </div>

      {TOGGLES.map((toggle) => (
        <SettingRow
          key={toggle.key}
          label={toggle.label}
          description={toggle.description}
          info={toggle.info}
          htmlFor={`${tenantId}-${toggle.key}`}
        >
          <Switch
            id={`${tenantId}-${toggle.key}`}
            checked={signals[toggle.key]}
            onCheckedChange={(next) =>
              void track(setAgentAccessSettings({ sites: { [tenantId]: { [toggle.key]: next } } }))
            }
          />
        </SettingRow>
      ))}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Crawlers (advanced)</summary>
        <div className="mt-3 space-y-2">
          <SettingRow
            label="Per-crawler list"
            info="Each AI company uses separate crawlers for answering and for training. This list shows which crawlers are allowed under your choices above."
            layout="stack"
          >
            <ul className="grid gap-1 sm:grid-cols-2">
              {NAMED_CRAWLERS.map((crawler) => {
                const allowed = signals[crawler.signal];
                return (
                  <li key={crawler.agent} className="flex items-center gap-2 text-xs">
                    {allowed ? (
                      <Check className="h-3 w-3 text-emerald-500" aria-label="Allowed" />
                    ) : (
                      <X className="h-3 w-3 text-red-500" aria-label="Blocked" />
                    )}
                    <span className="font-mono">{crawler.agent}</span>
                    <span className="text-muted-foreground">{crawler.vendor}</span>
                  </li>
                );
              })}
            </ul>
          </SettingRow>
        </div>
      </details>

      <p className="text-xs text-muted-foreground">
        These settings are requests that reputable crawlers honour. They can&apos;t stop a crawler
        that ignores the rules.
      </p>
    </div>
  );
}
