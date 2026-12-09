/**
 * Admin — Live Demos
 *
 * How garden_demo_render sees a demo here, the switches for the paid Vercel
 * Sandbox work (rendering, D25; cloud workspaces, §14.5 — both default OFF),
 * running workspaces, this month's sandbox spend against the hard wall
 * (D19), and the demo dependency list (§16, the only place it changes). Server component: env values never reach the client,
 * only "set / not set".
 */

import { getSurfaceStyles } from "@/lib/design/system";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { PLATFORM_SETTINGS } from "@/lib/domain/platform-settings/registry";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { getDemoOrigin } from "@/extensions/live-demos/server/config";
import { sandboxCredentialsAvailable } from "@/extensions/live-demos/server/sandbox-render";
import { runningWorkspaces, sandboxLedgerSummary } from "@/extensions/live-demos/server/sandbox-ledger";
import { formatUsd } from "@/extensions/live-demos/lib/sandbox-cost";
import { PlatformSettingSwitch } from "@/components/admin/PlatformSettingSwitch";
import { PlatformSettingNumber } from "@/components/admin/PlatformSettingNumber";
import { allAssistantSpendToday } from "@/extensions/live-demos/server/transcripts";
import { DependenciesPanel } from "@/extensions/live-demos/components/admin/DependenciesPanel";

export const dynamic = "force-dynamic";

/** Kill switches for demo outbound calls (L4, §15.8): ON by default, off answers 503 at once. */
const OUTBOUND_SWITCHES = ["liveDemos.emailActions", "liveDemos.vendor.stripe", "liveDemos.vendor.hubspot", "liveDemos.vendor.intercom"] as const;

export default async function AdminLiveDemosPage() {
  await requireRole("owner");
  const [assistantOn, assistantBudget, assistantSpent, sandboxOn, workspacesOn, ledger, running, ...outboundValues] = await Promise.all([
    getPlatformSetting("liveDemos.assistant"),
    getPlatformSetting("liveDemos.assistantDailyUsd"),
    allAssistantSpendToday().catch(() => 0),
    getPlatformSetting("liveDemos.sandboxRender"),
    getPlatformSetting("liveDemos.sandboxWorkspace"),
    sandboxLedgerSummary(),
    runningWorkspaces().catch(() => []),
    ...OUTBOUND_SWITCHES.map((key) => getPlatformSetting(key)),
  ]);
  const glass0 = getSurfaceStyles("glass-0");
  const card = { background: glass0.background, backdropFilter: glass0.backdropFilter };
  const spec = PLATFORM_SETTINGS["liveDemos.sandboxRender"];
  const workspaceSpec = PLATFORM_SETTINGS["liveDemos.sandboxWorkspace"];
  const purposeLabel: Record<string, string> = {
    "render-base": "Built the render browser",
    "demo-render": "Rendered a draft",
    "workspace-base": "Built the workspace base (Node + Vite)",
    "demo-workspace": "Cloud workspace session",
  };
  const explicitProject = Boolean(process.env.DEMO_SANDBOX_TOKEN && process.env.DEMO_SANDBOX_TEAM_ID && process.env.DEMO_SANDBOX_PROJECT_ID);
  const production = process.env.NODE_ENV === "production";

  const rows: Array<{ label: string; value: string; ok: boolean }> = [
    { label: "LIVE_DEMOS_ORIGIN", value: getDemoOrigin() ? "Set" : "Not set — demos can't be served or rendered", ok: Boolean(getDemoOrigin()) },
    {
      label: "1. Render service",
      value: process.env.DEMO_RENDER_URL ? "DEMO_RENDER_URL set (tried first, free)" : "DEMO_RENDER_URL not set",
      ok: Boolean(process.env.DEMO_RENDER_URL),
    },
    {
      label: "2. Vercel Sandbox",
      value: !sandboxOn
        ? "Off"
        : !sandboxCredentialsAvailable()
          ? "On, but no credentials here (DEMO_SANDBOX_TOKEN / _TEAM_ID / _PROJECT_ID)"
          : explicitProject
            ? "On — dedicated project"
            : "On — this deployment's own project (OIDC)",
      ok: sandboxOn && sandboxCredentialsAvailable(),
    },
    {
      label: "3. Local Playwright",
      value: production ? "Not in production" : "Dev only — used when 1 and 2 don't answer",
      ok: !production,
    },
  ];
  const spentPct = Math.min(100, Math.round((ledger.spentUsd / ledger.capUsd) * 100));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Live Demos</h1>
        <p className="text-muted-foreground mt-2">
          How garden_demo_render screenshots a demo&apos;s draft. Backends are tried in order; when none answers, the AI
          gets the browser-free file check instead.
        </p>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6" style={card}>
        <h3 className="text-lg font-semibold mb-4">Rendering</h3>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="font-mono text-muted-foreground">{row.label}</dt>
              <dd className={row.ok ? "" : "text-muted-foreground"}>{row.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-5" style={card}>
        <div>
          <h3 className="text-lg font-semibold">Outbound calls</h3>
          <p className="text-xs text-muted-foreground mt-1">
            What demo actions may reach outside the garden. These spend the demo owners&apos; own test accounts and Resend quota, inside each demo&apos;s daily caps; switching one off refuses those calls on the next request.
          </p>
        </div>
        {OUTBOUND_SWITCHES.map((key, i) => (
          <PlatformSettingSwitch
            key={key}
            settingKey={key}
            label={PLATFORM_SETTINGS[key].label}
            description={PLATFORM_SETTINGS[key].description}
            initialValue={Boolean(outboundValues[i])}
          />
        ))}
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-5" style={card}>
        <PlatformSettingSwitch
          settingKey="liveDemos.assistant"
          label={PLATFORM_SETTINGS["liveDemos.assistant"].label}
          description={PLATFORM_SETTINGS["liveDemos.assistant"].description}
          initialValue={assistantOn}
        />
        <PlatformSettingNumber
          settingKey="liveDemos.assistantDailyUsd"
          label={PLATFORM_SETTINGS["liveDemos.assistantDailyUsd"].label}
          description={PLATFORM_SETTINGS["liveDemos.assistantDailyUsd"].description}
          initialValue={assistantBudget}
          min={0}
          max={50}
          step={0.5}
          prefix="$"
        />
        <p className="text-xs text-muted-foreground">
          Spent by demo assistants today (UTC): {formatUsd(assistantSpent)} of {formatUsd(assistantBudget)}. Visitors&apos; chats are read in each demo&apos;s Live Demo tab, never in your chat list, and are deleted after 30 days.
        </p>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-5" style={card}>
        <PlatformSettingSwitch
          settingKey="liveDemos.sandboxRender"
          label={spec.label}
          description={spec.description}
          initialValue={sandboxOn}
        />
        <PlatformSettingSwitch
          settingKey="liveDemos.sandboxWorkspace"
          label={workspaceSpec.label}
          description={workspaceSpec.description}
          initialValue={workspacesOn}
        />
        <p className="text-xs text-muted-foreground">
          {running.length === 0
            ? "No cloud workspace is running."
            : `${running.length} cloud workspace${running.length === 1 ? "" : "s"} running now; each pauses after 5 idle minutes or 2 hours (cron every 10 minutes).`}
          {process.env.DEMO_SPEND_WEBHOOK_SECRET
            ? " Vercel's spend webhook is connected: if it fires, both switches turn off."
            : " DEMO_SPEND_WEBHOOK_SECRET isn't set, so Vercel's spend webhook can't switch sandbox work off."}
        </p>
        <div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium">Sandbox spend this month (UTC)</span>
            <span>
              {formatUsd(ledger.spentUsd)} of {formatUsd(ledger.capUsd)} · {ledger.sessions} session{ledger.sessions === 1 ? "" : "s"}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
            <div
              className={spentPct >= 90 ? "h-full bg-red-500" : spentPct >= 50 ? "h-full bg-amber-500" : "h-full bg-emerald-500"}
              style={{ width: `${spentPct}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            A hard wall: at the cap no new sandbox session starts until next month. You get an email at 50% and 90%,
            and once a day while the wall holds. Estimated from each session&apos;s own report (memory has a 1-minute
            minimum); the render base&apos;s snapshot storage (cents a month) isn&apos;t included.
          </p>
        </div>
        {ledger.recent.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="font-normal pb-1">When</th>
                <th className="font-normal pb-1">What</th>
                <th className="font-normal pb-1 text-right">Time</th>
                <th className="font-normal pb-1 text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {ledger.recent.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-t border-black/5 dark:border-white/5">
                  <td className="py-1">{new Date(r.at).toLocaleString()}</td>
                  <td className="py-1">
                    {purposeLabel[r.purpose] ?? r.purpose}
                    {r.outcome !== "ok" && <span className="text-red-600 dark:text-red-400"> · failed</span>}
                  </td>
                  <td className="py-1 text-right">{(r.durationMs / 1000).toFixed(1)} s</td>
                  <td className="py-1 text-right">
                    {formatUsd(r.costUsd)}
                    {r.estimated && <span className="text-muted-foreground"> est.</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <DependenciesPanel cardStyle={card} />
    </div>
  );
}
