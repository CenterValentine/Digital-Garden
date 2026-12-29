/**
 * Search & AI settings for one site (MCP-APPS-PLAN §8, D21): three requests a
 * site owner makes of crawlers, each with an (i) in plain words. Instant-apply;
 * the choice is read by robots.txt (lib/domain/publishing/agent-readable.ts).
 * Every toggle's defaults live in DEFAULT_CRAWLER_SIGNALS: search on, AI answers
 * on, AI training off.
 */

"use client";

import { useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";

import { Switch } from "@/components/client/ui/switch";
import { SavedIndicator, SettingRow, useSaveTracker } from "@/components/settings/ui";
import {
  MAX_OVERRIDE_PATH_CHARS,
  MAX_PATH_OVERRIDES,
  NAMED_CRAWLERS,
  normalizeOverrides,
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

type Choice = "inherit" | "on" | "off";
const SIGNAL_KEYS = ["search", "aiInput", "aiTrain"] as const;
const SIGNAL_LABELS: Record<(typeof SIGNAL_KEYS)[number], string> = { search: "Search engines", aiInput: "AI answers", aiTrain: "AI training" };
const CHOICE_LABELS: Record<Choice, string> = { inherit: "Same as the site", on: "On", off: "Off" };

interface OverrideRow {
  key: number;
  path: string;
  search: Choice;
  aiInput: Choice;
  aiTrain: Choice;
}

const toChoice = (value: boolean | undefined): Choice => (value === true ? "on" : value === false ? "off" : "inherit");
const isValidPath = (path: string) => path.startsWith("/") && !/\s/.test(path) && path.length <= MAX_OVERRIDE_PATH_CHARS;

/** Different rules for one page and everything under it (MCP-APPS-PLAN §8). */
function PathOverrides({ tenantId }: { tenantId: string }) {
  const stored = useSettingsStore((state) => state.agentAccess?.sites?.[tenantId]?.overrides);
  const setAgentAccessSettings = useSettingsStore((state) => state.setAgentAccessSettings);
  const { status, error, track } = useSaveTracker();
  const [rows, setRows] = useState<OverrideRow[]>(() =>
    normalizeOverrides(stored).map((o, index) => ({
      key: index,
      path: o.path,
      search: toChoice(o.signals.search),
      aiInput: toChoice(o.signals.aiInput),
      aiTrain: toChoice(o.signals.aiTrain),
    })),
  );
  const [nextKey, setNextKey] = useState(rows.length);

  // Only rows with a usable path and at least one choice are saved; the rest stay on screen as drafts.
  function persist(next: OverrideRow[]) {
    const overrides = next
      .filter((row) => isValidPath(row.path) && SIGNAL_KEYS.some((key) => row[key] !== "inherit"))
      .map((row) => ({
        path: row.path,
        ...Object.fromEntries(SIGNAL_KEYS.filter((key) => row[key] !== "inherit").map((key) => [key, row[key] === "on"])),
      }));
    void track(setAgentAccessSettings({ sites: { [tenantId]: { overrides } } }));
  }

  function update(key: number, patch: Partial<OverrideRow>, save: boolean) {
    const next = rows.map((row) => (row.key === key ? { ...row, ...patch } : row));
    setRows(next);
    if (save) persist(next);
  }

  return (
    <SettingRow
      label="Override for this path"
      description="Different rules for one page and everything under it."
      info="Use different rules for this page and everything under it, e.g. keep a drafts section out of search while the rest of the site is listed. Leave a choice on “Same as the site” to follow the settings above."
      layout="stack"
    >
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.key} className="space-y-2 rounded-md border border-black/10 p-3 dark:border-white/10">
            <div className="flex items-center gap-2">
              <input
                aria-label="Path"
                value={row.path}
                maxLength={MAX_OVERRIDE_PATH_CHARS}
                placeholder="/drafts"
                onChange={(event) => update(row.key, { path: event.target.value.trim() }, false)}
                onBlur={() => persist(rows)}
                className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-sm"
              />
              <button
                type="button"
                aria-label="Remove this override"
                onClick={() => {
                  const next = rows.filter((r) => r.key !== row.key);
                  setRows(next);
                  persist(next);
                }}
                className="rounded-md p-1.5 text-muted-foreground hover:text-foreground"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {row.path !== "" && !isValidPath(row.path) ? (
              <p className="text-xs text-destructive">Start with a / and leave out spaces, for example /drafts.</p>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-3">
              {SIGNAL_KEYS.map((key) => (
                <label key={key} className="space-y-1 text-xs text-muted-foreground">
                  {SIGNAL_LABELS[key]}
                  <select
                    value={row[key]}
                    onChange={(event) => update(row.key, { [key]: event.target.value as Choice }, true)}
                    className="block w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
                  >
                    {(Object.keys(CHOICE_LABELS) as Choice[]).map((choice) => (
                      <option key={choice} value={choice}>
                        {CHOICE_LABELS[choice]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
        ))}
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={rows.length >= MAX_PATH_OVERRIDES}
            onClick={() => {
              setRows([...rows, { key: nextKey, path: "", search: "inherit", aiInput: "inherit", aiTrain: "inherit" }]);
              setNextKey(nextKey + 1);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-sm disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" /> Add a path
          </button>
          <SavedIndicator status={status} error={error} />
        </div>
      </div>
    </SettingRow>
  );
}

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

      <PathOverrides tenantId={tenantId} />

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
                      <Check className="h-3 w-3 text-ink-accent" aria-label="Allowed" />
                    ) : (
                      <X className="h-3 w-3 text-destructive" aria-label="Blocked" />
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
        that ignores the rules. Assistants that fetch a page because someone asked them to (such as
        ChatGPT-User or Perplexity-User) may not follow robots.txt at all.
      </p>
    </div>
  );
}
