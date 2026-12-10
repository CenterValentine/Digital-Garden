"use client";

/**
 * Settings → Extensions → Live Demos: the Demos overview (LIVE-DEMOS-PLAN §6,
 * L3). Every demo with a week of views and gateway outcomes, the most-refused
 * calls, the visitors most often rate-limited (hashed IPs), and this month's
 * sandbox spend. The shell provides the page frame; this renders sections only.
 */

import { useEffect, useState } from "react";
import { SettingSection } from "@/components/settings/ui/SettingSection";
import { liveDemosApi, type DemosOverviewDto } from "../lib/api";
import { TestAccountsSection } from "./TestAccountsSection";

function usd(value: number): string {
  return `$${value.toFixed(2)}`;
}

export default function LiveDemosSettingsPage() {
  const [overview, setOverview] = useState<DemosOverviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void liveDemosApi.overview().then((result) => {
      if (cancelled) return;
      if (result.data) setOverview(result.data);
      else setError(result.error ?? "Couldn't load the overview.");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <SettingSection title="Demos overview">
        <p className="text-sm text-amber-700 dark:text-amber-400">{error}</p>
      </SettingSection>
    );
  }
  if (!overview) {
    return (
      <SettingSection title="Demos overview">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </SettingSection>
    );
  }

  const cell = "px-2 py-1.5 text-left";
  return (
    <div className="space-y-6">
      <SettingSection
        title="Demos overview"
        description="The last 7 days of every Live Demo you own: page views, and the calls pages made to their actions."
      >
        {overview.demosDisabled && (
          <p className="mb-3 text-sm text-amber-700 dark:text-amber-400">All demos are switched off (the global kill is on).</p>
        )}
        {overview.demos.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Live Demos yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className={cell}>Demo</th>
                  <th className={cell}>Status</th>
                  <th className={cell}>Views</th>
                  <th className={cell}>Calls</th>
                  <th className={cell}>Refused</th>
                  <th className={cell}>Limited</th>
                  <th className={cell}>Failed</th>
                </tr>
              </thead>
              <tbody>
                {overview.demos.map((demo) => (
                  <tr key={demo.contentId} className="border-t border-black/5 dark:border-white/10">
                    <td className={cell}>
                      <span className="block">{demo.title}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{demo.slug}</span>
                    </td>
                    <td className={cell}>{demo.effectiveStatus}</td>
                    <td className={cell}>{demo.views7d}</td>
                    <td className={cell}>{demo.actions7d.ok}</td>
                    <td className={cell}>{demo.actions7d.denied}</td>
                    <td className={`${cell} ${demo.actions7d.limited ? "text-amber-700 dark:text-amber-400" : ""}`}>{demo.actions7d.limited}</td>
                    <td className={`${cell} ${demo.actions7d.error ? "text-red-600 dark:text-red-400" : ""}`}>{demo.actions7d.error}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingSection>

      <SettingSection title="Top refusals" description="The calls refused most often this week, and why.">
        {overview.topRefusals.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing refused this week.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {overview.topRefusals.map((r, i) => (
              <li key={`${r.demoTitle}-${r.action}-${r.reason}-${i}`}>
                <span className="font-medium">{r.count}×</span> {r.demoTitle} · <span className="font-mono">{r.action || "?"}</span> · {r.outcome}
                {r.reason ? ` (${r.reason})` : ""}
              </li>
            ))}
          </ul>
        )}
      </SettingSection>

      <SettingSection
        title="Most limited visitors"
        description="Visitors (a hashed IP — the address itself is never stored) whose calls were rate-limited most this week."
      >
        {overview.topLimitedVisitors.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one hit a limit this week.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {overview.topLimitedVisitors.map((v) => (
              <li key={`${v.ipHash}-${v.demoTitle}`}>
                <span className="font-mono">{v.ipHash}</span> · {v.demoTitle} · {v.count} limited call{v.count === 1 ? "" : "s"}
              </li>
            ))}
          </ul>
        )}
      </SettingSection>

      <SettingSection title="Sandbox spend" description="Vercel Sandbox use this month (renders and cloud workspaces), against the hard wall.">
        <p className="text-sm">
          {usd(overview.sandboxSpend.spentUsd)} of {usd(overview.sandboxSpend.capUsd)}
        </p>
      </SettingSection>

      <TestAccountsSection />
    </div>
  );
}
